# Ported from /data/workspace/bp-bench/suite/adapters/dbos/adapter. The reference file carried a
# shebang pointing at the reference suite's virtualenv; the interpreter is now chosen by the
# `adapter` wrapper in this directory (BP_DBOS_PYTHON).
"""DBOS Transact (Python) adapter.

One DBOS workflow per job, workflow id = job_id, on a database-backed DBOS queue:
  prepare       @DBOS.step        read + sha256 + canonical
  send_effect   @DBOS.step        POST /effect, library step retries
  store_output  datasource txn    output row and step checkpoint commit in one transaction
  return        workflow SUCCESS  = the acknowledgement
Claiming, recovery after SIGKILL, retries and fencing are all DBOS's own.

BP_DBOS_QUERY=1 (default): on an error response the step does the contract's GET /effect before
letting DBOS retry. BP_DBOS_QUERY=0: no query, bare DBOS step retry.
A step re-executed after a crash never queries: DBOS does not tell it that it ran before.
"""
import hashlib
import json
import os
import signal
import sys
import time
import urllib.parse
import urllib.request

import psycopg
import sqlalchemy as sa
from dbos import DBOS, DBOSClient, SQLAlchemyDatasource
from dbos._error import DBOSMaxStepRetriesExceeded

PG = os.environ.get("BP_DBOS_PG_URL", "postgres://bp:bp@127.0.0.1:5432/bp_dbos").replace("postgres://", "postgresql://")
OUT = os.environ.get("BP_OUT", "/tmp/bp-out")
BASE = os.environ.get("BP_RECEIVER_URL", "http://127.0.0.1:8099")
FAULT = os.environ.get("BP_FAULT", "")
FAULT_AFTER = int(os.environ.get("BP_FAULT_AFTER") or 1)
QUERY = os.environ.get("BP_DBOS_QUERY", "1") == "1"
APP, QUEUE = "bp-dbos-bench", "bp_jobs"
WORKER_CONCURRENCY = int(os.environ.get("BP_DBOS_CONCURRENCY", "1"))  # 1 = same as fsq

hits = 0


def fault_point(name):
    global hits
    if FAULT != name:
        return
    hits += 1
    if hits == FAULT_AFTER:
        os.kill(os.getpid(), signal.SIGKILL)


def ledger(name, **row):
    data = (json.dumps({"ts": int(time.time() * 1000), **row}) + "\n").encode()
    fd = os.open(os.path.join(OUT, name), os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
    try:
        os.write(fd, data)
    finally:
        os.close(fd)


def http(method, path, body=None):
    req = urllib.request.Request(
        BASE + path, method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={"content-type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as r:  # raises on 5xx and on a dropped connection
        return json.loads(r.read())


def canonical(data):
    total, counts = 0, {}
    for line in data.split(b"\n"):
        if not line.strip():
            continue
        total += 1
        try:
            typ = json.loads(line).get("type")
        except (ValueError, AttributeError):
            continue
        if isinstance(typ, str):
            counts[typ] = counts.get(typ, 0) + 1
    return f"total={total};" + "".join(f"{k}={counts[k]};" for k in sorted(counts))


def recovery_attempts(job_id):  # ledger decoration only: DBOS's own dispatch counter
    with psycopg.connect(PG) as c:
        return c.execute("SELECT recovery_attempts FROM dbos.workflow_status WHERE workflow_uuid=%s", (job_id,)).fetchone()[0]


def build():
    DBOS(config={"name": APP, "system_database_url": PG, "log_level": "INFO"})
    ds = SQLAlchemyDatasource.create(PG)

    @DBOS.step()
    def prepare(env):
        with open(env["input_uri"].removeprefix("file://"), "rb") as f:
            data = f.read()
        if hashlib.sha256(data).hexdigest() != env["input_sha256"]:
            return None
        canon = canonical(data)
        fault_point("mid_work")
        return canon

    @DBOS.step(retries_allowed=True, max_attempts=3, interval_seconds=0.5)
    def send_effect(env, canon):
        job_id, key = env["job_id"], env["effect_key"]
        ledger("attempts.jsonl", job_id=job_id, phase="effect_post", step_attempt=DBOS.step_status.current_attempt)
        try:
            digest = http("POST", "/effect", {"effect_key": key, "job_id": job_id, "canonical": canon})["digest"]
        except Exception as e:
            ledger("attempts.jsonl", job_id=job_id, phase="effect_unknown", error=repr(e))
            if not QUERY:
                raise
            q = http("GET", "/effect?key=" + urllib.parse.quote(key, safe=""))
            if not q["found"]:
                raise
            digest = q["digest"]
        # The effect has landed; the step's checkpoint is not yet written.
        fault_point("after_effect_before_ack")
        return digest

    @ds.transaction()
    def store_output(job_id, state, digest):
        ds.sql_session().execute(
            sa.text("INSERT INTO bp_outputs (job_id, state, digest) VALUES (:j, :s, :d)"),
            {"j": job_id, "s": state, "d": digest},
        )

    @DBOS.workflow(name="run_job")
    def run_job(env):
        job_id = env["job_id"]
        attempt = recovery_attempts(job_id)
        ledger("attempts.jsonl", job_id=job_id, attempt=attempt, phase="claimed")
        fault_point("after_claim")
        canon, digest = prepare(env), None
        if canon is None:
            state = "failed_permanent"
        else:
            try:
                digest, state = send_effect(env, canon), "completed"
            except DBOSMaxStepRetriesExceeded:
                state = "held"
        store_output(job_id, state, digest)
        fault_point("after_output_before_ack")
        ledger("attempts.jsonl", job_id=job_id, attempt=attempt, phase=state)
        return state


def cmd_reset():
    with psycopg.connect(PG, autocommit=True) as c:
        c.execute("DROP SCHEMA IF EXISTS dbos CASCADE")
        c.execute("DROP TABLE IF EXISTS bp_outputs")
        c.execute("CREATE TABLE bp_outputs (job_id text PRIMARY KEY, state text NOT NULL, digest text)")
    build()
    DBOS.launch()
    DBOS.register_queue(QUEUE, worker_concurrency=WORKER_CONCURRENCY, polling_interval_sec=0.05)
    DBOS.destroy()


def cmd_submit(path):
    with open(path) as f:
        manifest = json.load(f)
    client = DBOSClient(system_database_url=PG, application_name=APP)
    for env in manifest:
        client.enqueue({"workflow_name": "run_job", "queue_name": QUEUE, "workflow_id": env["job_id"]}, env)
        ledger("submissions.jsonl", job_id=env["job_id"], effect_key=env["effect_key"])
    client.destroy()
    print(f"submitted {len(manifest)}")


def cmd_worker():
    build()
    DBOS.launch()  # recovers this executor's PENDING workflows, then polls the queue
    with psycopg.connect(PG, autocommit=True) as c:
        while c.execute(
            "SELECT count(*) FROM dbos.workflow_status WHERE name='run_job' AND status IN ('ENQUEUED','PENDING','DELAYED')"
        ).fetchone()[0]:
            time.sleep(0.05)
    DBOS.destroy()
    print("worker drained")


def cmd_dump():
    # A job is terminal only once DBOS says so; an output row without SUCCESS is not "completed".
    other = {"ENQUEUED": "pending", "DELAYED": "pending", "PENDING": "running"}
    with psycopg.connect(PG) as c:
        for job_id, status, state, digest in c.execute(
            "SELECT w.workflow_uuid, w.status, o.state, o.digest FROM dbos.workflow_status w "
            "LEFT JOIN bp_outputs o ON o.job_id = w.workflow_uuid WHERE w.name='run_job' ORDER BY 1"
        ):
            final = (state or "success_without_output") if status == "SUCCESS" else other.get(status, "failed_permanent")
            print(json.dumps({"job_id": job_id, "state": final, "digest": digest}))


os.makedirs(OUT, exist_ok=True)
match sys.argv[1:]:
    case ["reset"]:
        cmd_reset()
    case ["submit", path]:
        cmd_submit(path)
    case ["worker"]:
        cmd_worker()
    case ["dump"]:
        cmd_dump()
    case _:
        sys.exit("usage: adapter reset|submit <manifest>|worker|dump")
