# Correctness benchmark summary

- results: `/data/workspace/bp-bench/port/results`
- adapters: fsq, naive, pgboss, pgboss_intent, bullmq, river, dbos, bpmin, bloodjobs, varmq, bp
- cells expected: 176, measured: 160
- cells whose verdict differs from the published one: 0
- cells missing, errored or unsupported: 0

## Crash and lost-acknowledgement matrix (6 cells per mode)

| adapter | version | dedupe | no-dedupe | published dedupe | published no-dedupe | match |
| --- | --- | --- | --- | --- | --- | --- |
| `fsq` | fsq reference implementation (Node, zero dependencies) | 6/6 | 6/6 | 6/6 | 6/6 | yes |
| `naive` | naive control (Node, zero dependencies) | 6/6 | 4/6 | 6/6 | 4/6 | yes |
| `pgboss` | pg-boss 12.43.0 (Node, pg 8.23.1) | 6/6 | 4/6 | 6/6 | 4/6 | yes |
| `pgboss_intent` | pg-boss 12.43.0 + intent record (Node, pg 8.23.1) | 6/6 | 6/6 | 6/6 | 6/6 | yes |
| `bullmq` | BullMQ 6.9.8 (Node, ioredis 6.2.0) | 6/6 | 4/6 | 6/6 | 4/6 | yes |
| `river` | river v0.51.3 (Go 1.27.5, pgx v5.11.0) | 6/6 | 4/6 | 6/6 | 4/6 | yes |
| `dbos` | dbos 3.9.0 (Python 3.13.5) | 6/6 | 5/6 | 6/6 | 5/6 | yes |
| `bpmin` | bpmin design (Node CommonJS, pg 8.23.1) | 6/6 | 6/6 | 6/6 | 6/6 | yes |
| `bloodjobs` | blood-jobs 0.3.1 on Blood 0.0.26 | 6/6 | 6/6 | 6/6 | 6/6 | yes |
| `varmq` | varmq commit e7af64a (Go 1.27) | 2/6 | 2/6 | 2/6 | 2/6 | yes |
| `bp` | unknown | slot empty | slot empty | 0/6 | 0/6 | - |

## Split-brain takeover cells

| adapter | hold after, no-dedupe | hold after, dedupe | hold before, no-dedupe | hold before, dedupe |
| --- | --- | --- | --- | --- |
| `fsq` | PASS | PASS | FAIL | PASS |
| `naive` | FAIL | PASS | FAIL | PASS |
| `pgboss` | FAIL | PASS | FAIL | PASS |
| `pgboss_intent` | PASS | PASS | FAIL | PASS |
| `bullmq` | FAIL | PASS | FAIL | PASS |
| `river` | FAIL | PASS | FAIL | PASS |
| `dbos` | FAIL | PASS | FAIL | PASS |
| `bpmin` | invalid: PASS | invalid: PASS | invalid: PASS | invalid: PASS |
| `bloodjobs` | PASS | PASS | FAIL | PASS |
| `varmq` | invalid: PASS | invalid: PASS | invalid: PASS | invalid: PASS |
| `bp` | slot empty | slot empty | slot empty | slot empty |

## Cells whose verdict differs from the published one

None. Every cell with a published verdict reproduced it.

