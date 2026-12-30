// varmq adapter for the Blood Pool benchmark harness.
//
// varmq's BindQueue is an in-process, at-most-once in-memory worker pool: jobs
// live only in the process and are lost if it exits. The harness runs `submit`
// and `worker` as separate CLI invocations, so `submit` writes a one-shot
// handoff file that `worker` reads and deletes before enqueueing the jobs into
// varmq's in-memory queue. From that point the queue exists only in memory: a
// SIGKILL loses the in-flight job and everything still queued, and recovery
// runs of `worker` do not resurrect them. Output rows are the worker's normal
// step 5 record and live in the adapter's store for `dump`.
package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"

	"github.com/goptics/varmq"
)

type Envelope struct {
	JobID       string `json:"job_id"`
	Workload    string `json:"workload"`
	InputURI    string `json:"input_uri"`
	InputSHA256 string `json:"input_sha256"`
	EffectKey   string `json:"effect_key"`
	SubmitTSNS  int64  `json:"submit_ts_ns"`
	AttemptHint int    `json:"attempt_hint"`
}

type Output struct {
	JobID  string  `json:"job_id"`
	State  string  `json:"state"`
	Digest *string `json:"digest"`
}

var (
	storeDir   = envOr("BP_STORE", "/data/workspace/bp-bench/stores/varmq")
	outDir     = envOr("BP_OUT", "/tmp/bp-out")
	receiver   = strings.TrimRight(envOr("BP_RECEIVER_URL", "http://127.0.0.1:8099"), "/")
	fault      = os.Getenv("BP_FAULT")
	faultAfter = envInt("BP_FAULT_AFTER", 1)
	faultHits  int
	client     = &http.Client{Timeout: 30 * time.Second}
)

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	var n int
	if v := os.Getenv(key); v != "" {
		if _, err := fmt.Sscanf(v, "%d", &n); err == nil && n > 0 {
			return n
		}
	}
	return def
}

func faultPoint(name string) {
	if fault == "" || fault != name {
		return
	}
	faultHits++
	if faultHits == faultAfter {
		_ = syscall.Kill(os.Getpid(), syscall.SIGKILL)
		time.Sleep(time.Second)
	}
}

func appendLedger(name string, row map[string]any) {
	row["ts"] = time.Now().UnixMilli()
	b, err := json.Marshal(row)
	if err != nil {
		return
	}
	b = append(b, '\n')
	f, err := os.OpenFile(filepath.Join(outDir, name), os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o644)
	if err != nil {
		return
	}
	_, _ = f.Write(b)
	_ = f.Close()
}

func writeJSONAtomic(path string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if _, err := f.Write(b); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func writeOutput(o Output) {
	_ = writeJSONAtomic(filepath.Join(storeDir, "outputs", o.JobID+".json"), o)
}

type effectRequest struct {
	EffectKey string `json:"effect_key"`
	JobID     string `json:"job_id"`
	Canonical string `json:"canonical"`
}

type effectResponse struct {
	Digest string `json:"digest"`
	Found  bool   `json:"found"`
}

func postEffect(key, jobID, canon string) (string, error) {
	body, err := json.Marshal(effectRequest{EffectKey: key, JobID: jobID, Canonical: canon})
	if err != nil {
		return "", err
	}
	req, err := http.NewRequest(http.MethodPost, receiver+"/effect", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("content-type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("status %d", resp.StatusCode)
	}
	var r effectResponse
	if err := json.Unmarshal(data, &r); err != nil {
		return "", err
	}
	return r.Digest, nil
}

func queryEffect(key string) (bool, string, error) {
	resp, err := client.Get(receiver + "/effect?key=" + url.QueryEscape(key))
	if err != nil {
		return false, "", err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return false, "", fmt.Errorf("status %d", resp.StatusCode)
	}
	var r effectResponse
	if err := json.Unmarshal(data, &r); err != nil {
		return false, "", err
	}
	return r.Found, r.Digest, nil
}

func canonical(data []byte) string {
	total := 0
	counts := map[string]int{}
	for _, line := range bytes.Split(data, []byte("\n")) {
		if len(bytes.TrimSpace(line)) == 0 {
			continue
		}
		total++
		var obj map[string]json.RawMessage
		if err := json.Unmarshal(line, &obj); err != nil {
			continue
		}
		raw, ok := obj["type"]
		if !ok {
			continue
		}
		var typ string
		if err := json.Unmarshal(raw, &typ); err != nil {
			continue
		}
		counts[typ]++
	}
	keys := make([]string, 0, len(counts))
	for k := range counts {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var sb strings.Builder
	fmt.Fprintf(&sb, "total=%d;", total)
	for _, k := range keys {
		fmt.Fprintf(&sb, "%s=%d;", k, counts[k])
	}
	return sb.String()
}

func processJob(env Envelope) {
	appendLedger("attempts.jsonl", map[string]any{
		"job_id": env.JobID, "attempt": 1, "phase": "claimed",
	})
	faultPoint("after_claim")

	path := strings.TrimPrefix(env.InputURI, "file://")
	data, err := os.ReadFile(path)
	if err != nil {
		appendLedger("attempts.jsonl", map[string]any{
			"job_id": env.JobID, "attempt": 1, "phase": "error", "error": err.Error(),
		})
		writeOutput(Output{JobID: env.JobID, State: "failed_permanent", Digest: nil})
		return
	}
	sum := sha256.Sum256(data)
	if hex.EncodeToString(sum[:]) != env.InputSHA256 {
		writeOutput(Output{JobID: env.JobID, State: "failed_permanent", Digest: nil})
		appendLedger("attempts.jsonl", map[string]any{
			"job_id": env.JobID, "attempt": 1, "phase": "failed_permanent",
		})
		return
	}
	canon := canonical(data)
	faultPoint("mid_work")

	digest, err := postEffect(env.EffectKey, env.JobID, canon)
	if err != nil {
		// Unknown outcome: query before deciding, as the contract requires.
		// varmq has no retry/redelivery of its own to fall back on.
		appendLedger("attempts.jsonl", map[string]any{
			"job_id": env.JobID, "attempt": 1, "phase": "effect_unknown", "error": err.Error(),
		})
		found, qdigest, qerr := queryEffect(env.EffectKey)
		if qerr == nil && found {
			digest = qdigest
		} else {
			writeOutput(Output{JobID: env.JobID, State: "held", Digest: nil})
			appendLedger("attempts.jsonl", map[string]any{
				"job_id": env.JobID, "attempt": 1, "phase": "held",
			})
			return
		}
	}
	faultPoint("after_effect_before_ack")
	writeOutput(Output{JobID: env.JobID, State: "completed", Digest: &digest})
	faultPoint("after_output_before_ack")
	appendLedger("attempts.jsonl", map[string]any{
		"job_id": env.JobID, "attempt": 1, "phase": "completed",
	})
}

func runReset() {
	_ = os.RemoveAll(storeDir)
	_ = os.MkdirAll(filepath.Join(storeDir, "outputs"), 0o755)
	_ = os.MkdirAll(outDir, 0o755)
}

func runSubmit(manifestPath string) {
	raw, err := os.ReadFile(manifestPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, "read manifest:", err)
		os.Exit(1)
	}
	var jobs []Envelope
	if err := json.Unmarshal(raw, &jobs); err != nil {
		fmt.Fprintln(os.Stderr, "parse manifest:", err)
		os.Exit(1)
	}
	_ = os.MkdirAll(filepath.Join(storeDir, "outputs"), 0o755)
	_ = os.MkdirAll(outDir, 0o755)
	if err := writeJSONAtomic(filepath.Join(storeDir, "submitted.json"), jobs); err != nil {
		fmt.Fprintln(os.Stderr, "write submitted:", err)
		os.Exit(1)
	}
	if err := writeJSONAtomic(filepath.Join(storeDir, "pending.json"), jobs); err != nil {
		fmt.Fprintln(os.Stderr, "write pending:", err)
		os.Exit(1)
	}
	for _, env := range jobs {
		appendLedger("submissions.jsonl", map[string]any{
			"job_id": env.JobID, "effect_key": env.EffectKey,
		})
	}
	fmt.Printf("submitted %d\n", len(jobs))
}

func runWorker() {
	_ = os.MkdirAll(outDir, 0o755)
	_ = os.MkdirAll(filepath.Join(storeDir, "outputs"), 0o755)

	pendingPath := filepath.Join(storeDir, "pending.json")
	raw, err := os.ReadFile(pendingPath)
	if err != nil {
		if os.IsNotExist(err) {
			fmt.Println("worker drained")
			return
		}
		fmt.Fprintln(os.Stderr, "read pending:", err)
		os.Exit(1)
	}
	var jobs []Envelope
	if err := json.Unmarshal(raw, &jobs); err != nil {
		fmt.Fprintln(os.Stderr, "parse pending:", err)
		os.Exit(1)
	}
	// One-shot handoff for the harness's split submit/worker CLI. Deleting it
	// before the jobs enter varmq means recovery runs cannot resurrect anything
	// the dead worker still had in its in-memory queue.
	if err := os.Remove(pendingPath); err != nil && !os.IsNotExist(err) {
		fmt.Fprintln(os.Stderr, "remove pending:", err)
		os.Exit(1)
	}

	worker := varmq.NewWorker(func(j varmq.Job[Envelope]) {
		processJob(j.Data())
	})
	queue := worker.BindQueue()
	for _, env := range jobs {
		if _, ok := queue.Add(env); !ok {
			fmt.Fprintf(os.Stderr, "varmq refused job %s\n", env.JobID)
		}
	}
	worker.Wait()
	fmt.Println("worker drained")
}

func runDump() {
	var submitted []Envelope
	if raw, err := os.ReadFile(filepath.Join(storeDir, "submitted.json")); err == nil {
		_ = json.Unmarshal(raw, &submitted)
	}
	sort.Slice(submitted, func(i, j int) bool { return submitted[i].JobID < submitted[j].JobID })
	for _, env := range submitted {
		raw, err := os.ReadFile(filepath.Join(storeDir, "outputs", env.JobID+".json"))
		if err == nil {
			var o Output
			if json.Unmarshal(raw, &o) == nil {
				b, _ := json.Marshal(o)
				fmt.Println(string(b))
				continue
			}
		}
		// No output row: the job was submitted but never reached a terminal
		// state in this store (after a SIGKILL it vanished with the pool).
		o := Output{JobID: env.JobID, State: "pending", Digest: nil}
		b, _ := json.Marshal(o)
		fmt.Println(string(b))
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, "usage: adapter reset|submit <manifest>|worker|dump")
	os.Exit(2)
}

func main() {
	if len(os.Args) < 2 {
		usage()
	}
	switch os.Args[1] {
	case "reset":
		runReset()
	case "submit":
		if len(os.Args) < 3 {
			usage()
		}
		runSubmit(os.Args[2])
	case "worker":
		runWorker()
	case "dump":
		runDump()
	default:
		usage()
	}
}
