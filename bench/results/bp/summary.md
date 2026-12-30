# Correctness benchmark summary

- results: `/data/workspace/bp-bench/bp-results`
- adapters: bp
- cells expected: 16, measured: 16
- cells whose verdict differs from the published one: 0
- cells missing, errored or unsupported: 0

## Crash and lost-acknowledgement matrix (6 cells per mode)

| adapter | version | dedupe | no-dedupe | published dedupe | published no-dedupe | match |
| --- | --- | --- | --- | --- | --- | --- |
| `bp` | Blood Pool 0.1.0 (in-process) | 6/6 | 6/6 | 0/6 | 0/6 | yes |

## Split-brain takeover cells

| adapter | hold after, no-dedupe | hold after, dedupe | hold before, no-dedupe | hold before, dedupe |
| --- | --- | --- | --- | --- |
| `bp` | PASS | PASS | PASS | PASS |

## Cells whose verdict differs from the published one

None. Every cell with a published verdict reproduced it.

