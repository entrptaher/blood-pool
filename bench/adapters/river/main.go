package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/riverdriver/riverpgxv5"
	"github.com/riverqueue/river/rivermigrate"
	"github.com/riverqueue/river/rivertype"
)

const (
	queueName = "gharchive_enrich"
	kindName  = "gharchive_enrich"
)

type Envelope struct {
	JobID        string `json:"job_id"`
	Workload     string `json:"workload"`
	InputURI     string `json:"input_uri"`
	InputSHA256  string `json:"input_sha256"`
	EffectKey    string `json:"effect_key"`
	SubmitTsNs   int64  `json:"submit_ts_ns"`
	AttemptHint  int    `json:"attempt_hint"`
}

func (Envelope) Kind() string { return kindName }

type outputRow struct {
	JobID  string  `json:"job_id"`
	State  string  `json:"state"`
	Digest *string `json:"digest"`
}

type shortRetry struct{}

func (shortRetry) NextRetry(job *rivertype.JobRow) time.Time {
	return time.Now().UTC().Add(1 * time.Second)
}

var (
	faultHits atomic.Int64
	httpClient = &http.Client{Timeout: 15 * time.Second}
)

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func pgURL() string {
	if v := os.Getenv("BP_RIVER_PG_URL"); v != "" {
		return v
	}
	return "postgres://bp:bp@127.0.0.1:5432/bp_river"
}

func outDir() string { return envOr("BP_OUT", "/data/workspace/bp-bench/stores/river") }
func receiver() string { return envOr("BP_RECEIVER_URL", "http://127.0.0.1:8099") }

func ledger(name string, row map[string]any) {
	row["ts"] = time.Now().UnixMilli()
	b, err := json.Marshal(row)
	if err != nil {
		log.Printf("ledger marshal: %v", err)
		return
	}
	b = append(b, '\n')
	path := filepath.Join(outDir(), name)
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0o644)
	if err != nil {
		log.Printf("ledger open: %v", err)
		return
	}
	_, _ = f.Write(b)
	_ = f.Sync()
	_ = f.Close()
}

func faultPoint(name string) {
	if os.Getenv("BP_FAULT") != name {
		return
	}
	n := faultHits.Add(1)
	after := int64(1)
	if v := os.Getenv("BP_FAULT_AFTER"); v != "" {
		if parsed, err := strconv.ParseInt(v, 10, 64); err == nil {
			after = parsed
		}
	}
	if n == after {
		_ = syscall.Kill(os.Getpid(), syscall.SIGKILL)
	}
}

func canonical(data []byte) string {
	total := 0
	counts := map[string]int{}
	for _, line := range bytes.Split(data, []byte("\n")) {
		if len(bytes.TrimSpace(line)) == 0 {
			continue
		}
		total++
		var obj map[string]any
		if err := json.Unmarshal(line, &obj); err != nil {
			continue
		}
		if t, ok := obj["type"].(string); ok {
			counts[t]++
		}
	}
	keys := make([]string, 0, len(counts))
	for k := range counts {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var b strings.Builder
	fmt.Fprintf(&b, "total=%d;", total)
	for _, k := range keys {
		fmt.Fprintf(&b, "%s=%d;", k, counts[k])
	}
	return b.String()
}

func httpJSON(method, path string, body any) (map[string]any, error) {
	var rdr io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		rdr = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, receiver()+path, rdr)
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("content-type", "application/json")
	}
	res, err := httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		return nil, err
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("status %d", res.StatusCode)
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	return out, nil
}

func digestOf(m map[string]any) *string {
	if m == nil {
		return nil
	}
	if d, ok := m["digest"].(string); ok && d != "" {
		return &d
	}
	return nil
}

func storeOutput(ctx context.Context, pool *pgxpool.Pool, jobID, state string, digest *string) error {
	_, err := pool.Exec(ctx, `
		INSERT INTO bp_outputs (job_id, state, digest)
		VALUES ($1, $2, $3)
		ON CONFLICT (job_id) DO UPDATE SET state = excluded.state, digest = excluded.digest
	`, jobID, state, digest)
	return err
}

type worker struct {
	river.WorkerDefaults[Envelope]
	pool *pgxpool.Pool
}

func (w *worker) Work(ctx context.Context, job *river.Job[Envelope]) error {
	env := job.Args
	ledger("attempts.jsonl", map[string]any{"job_id": env.JobID, "attempt": job.Attempt, "phase": "claimed"})
	faultPoint("after_claim")

	path := strings.TrimPrefix(env.InputURI, "file://")
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	sum := sha256.Sum256(data)
	if hex.EncodeToString(sum[:]) != env.InputSHA256 {
		if err := storeOutput(ctx, w.pool, env.JobID, "failed_permanent", nil); err != nil {
			return err
		}
		ledger("attempts.jsonl", map[string]any{"job_id": env.JobID, "attempt": job.Attempt, "phase": "failed_permanent"})
		return river.JobCancel(fmt.Errorf("sha256 mismatch"))
	}
	canon := canonical(data)
	faultPoint("mid_work")

	// POST the effect. A dropped connection or 5xx is unknown: query once, then
	// either continue, hold, or let River retry. No outbox or prior-attempt skip.
	res, postErr := httpJSON("POST", "/effect", map[string]any{
		"effect_key": env.EffectKey,
		"job_id":     env.JobID,
		"canonical":  canon,
	})
	if postErr != nil {
		q, qErr := httpJSON("GET", "/effect?key="+url.QueryEscape(env.EffectKey), nil)
		if qErr != nil {
			if err := storeOutput(ctx, w.pool, env.JobID, "held", nil); err != nil {
				return err
			}
			ledger("attempts.jsonl", map[string]any{"job_id": env.JobID, "attempt": job.Attempt, "phase": "held"})
			return nil
		}
		found, _ := q["found"].(bool)
		if !found {
			ledger("attempts.jsonl", map[string]any{"job_id": env.JobID, "attempt": job.Attempt, "phase": "error", "error": postErr.Error()})
			return postErr
		}
		res = q
	}
	faultPoint("after_effect_before_ack")

	digest := digestOf(res)
	if err := storeOutput(ctx, w.pool, env.JobID, "completed", digest); err != nil {
		return err
	}
	faultPoint("after_output_before_ack")
	ledger("attempts.jsonl", map[string]any{"job_id": env.JobID, "attempt": job.Attempt, "phase": "completed"})
	return nil
}

func connect(ctx context.Context) (*pgxpool.Pool, error) {
	return pgxpool.New(ctx, pgURL())
}

func migrate(ctx context.Context, pool *pgxpool.Pool) error {
	migrator, err := rivermigrate.New(riverpgxv5.New(pool), nil)
	if err != nil {
		return err
	}
	_, err = migrator.Migrate(ctx, rivermigrate.DirectionUp, nil)
	return err
}

func ensureSchema(ctx context.Context, pool *pgxpool.Pool) error {
	if err := migrate(ctx, pool); err != nil {
		return err
	}
	_, err := pool.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS bp_outputs (
			job_id text PRIMARY KEY,
			state text NOT NULL,
			digest text
		)
	`)
	return err
}

func newInsertClient(pool *pgxpool.Pool) (*river.Client[pgx.Tx], error) {
	return river.NewClient(riverpgxv5.New(pool), &river.Config{
		SkipUnknownJobCheck: true,
	})
}

func newWorkClient(pool *pgxpool.Pool) (*river.Client[pgx.Tx], error) {
	workers := river.NewWorkers()
	river.AddWorker(workers, &worker{pool: pool})
	return river.NewClient(riverpgxv5.New(pool), &river.Config{
		FetchCooldown:         10 * time.Millisecond,
		FetchPollInterval:     50 * time.Millisecond,
		JobTimeout:            20 * time.Second,
		MaxAttempts:           8,
		RescueStuckJobsAfter:  21 * time.Second,
		RetryPolicy:           shortRetry{},
		TestOnly:              true,
		Workers:               workers,
		Queues: map[string]river.QueueConfig{
			queueName: {MaxWorkers: 1},
		},
	})
}

func cmdReset(ctx context.Context) error {
	pool, err := connect(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()
	_, err = pool.Exec(ctx, `
		DROP SCHEMA public CASCADE;
		CREATE SCHEMA public;
		GRANT ALL ON SCHEMA public TO bp;
		GRANT ALL ON SCHEMA public TO public;
	`)
	if err != nil {
		return err
	}
	if err := ensureSchema(ctx, pool); err != nil {
		return err
	}
	_ = os.MkdirAll(outDir(), 0o755)
	return nil
}

func cmdSubmit(ctx context.Context, manifestPath string) error {
	raw, err := os.ReadFile(manifestPath)
	if err != nil {
		return err
	}
	var jobs []Envelope
	if err := json.Unmarshal(raw, &jobs); err != nil {
		return err
	}
	pool, err := connect(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := ensureSchema(ctx, pool); err != nil {
		return err
	}
	client, err := newInsertClient(pool)
	if err != nil {
		return err
	}
	_ = os.MkdirAll(outDir(), 0o755)
	for _, env := range jobs {
		_, err := client.Insert(ctx, env, &river.InsertOpts{
			Queue:       queueName,
			MaxAttempts: 8,
		})
		if err != nil {
			return err
		}
		ledger("submissions.jsonl", map[string]any{"job_id": env.JobID, "effect_key": env.EffectKey})
	}
	fmt.Printf("submitted %d\n", len(jobs))
	return nil
}

func pendingCount(ctx context.Context, pool *pgxpool.Pool) (int, error) {
	var n int
	err := pool.QueryRow(ctx, `
		SELECT count(*) FROM river_job
		WHERE state NOT IN ('completed', 'cancelled', 'discarded')
	`).Scan(&n)
	return n, err
}

func cmdWorker(ctx context.Context) error {
	pool, err := connect(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := ensureSchema(ctx, pool); err != nil {
		return err
	}
	client, err := newWorkClient(pool)
	if err != nil {
		return err
	}
	if err := client.Start(ctx); err != nil {
		return err
	}
	defer func() {
		stopCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = client.Stop(stopCtx)
	}()

	deadline := time.Now().Add(3 * time.Minute)
	for {
		n, err := pendingCount(ctx, pool)
		if err != nil {
			return err
		}
		if n == 0 {
			fmt.Println("worker drained")
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("drain timeout with %d jobs still open", n)
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func mapState(riverState string, outState *string) string {
	if outState != nil && *outState != "" {
		switch riverState {
		case "completed", "cancelled", "discarded":
			return *outState
		}
	}
	switch riverState {
	case "completed":
		if outState != nil {
			return *outState
		}
		return "completed"
	case "cancelled", "discarded":
		return "failed_permanent"
	case "running":
		return "running"
	default:
		return "pending"
	}
}

func cmdDump(ctx context.Context) error {
	pool, err := connect(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := ensureSchema(ctx, pool); err != nil {
		return err
	}
	rows, err := pool.Query(ctx, `
		SELECT j.args->>'job_id' AS job_id, j.state::text, o.state, o.digest
		FROM river_job j
		LEFT JOIN bp_outputs o ON o.job_id = j.args->>'job_id'
		ORDER BY 1
	`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var jobID, riverState string
		var outState, digest *string
		if err := rows.Scan(&jobID, &riverState, &outState, &digest); err != nil {
			return err
		}
		row := outputRow{JobID: jobID, State: mapState(riverState, outState), Digest: digest}
		b, _ := json.Marshal(row)
		fmt.Println(string(b))
	}
	return rows.Err()
}

func main() {
	log.SetOutput(os.Stderr)
	if err := os.MkdirAll(outDir(), 0o755); err != nil {
		log.Fatal(err)
	}
	ctx := context.Background()
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: adapter reset|submit <manifest>|worker|dump")
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "reset":
		err = cmdReset(ctx)
	case "submit":
		if len(os.Args) < 3 {
			fmt.Fprintln(os.Stderr, "usage: adapter submit <manifest>")
			os.Exit(2)
		}
		err = cmdSubmit(ctx, os.Args[2])
	case "worker":
		err = cmdWorker(ctx)
	case "dump":
		err = cmdDump(ctx)
	default:
		fmt.Fprintln(os.Stderr, "usage: adapter reset|submit <manifest>|worker|dump")
		os.Exit(2)
	}
	if err != nil {
		log.Fatal(err)
	}
}
