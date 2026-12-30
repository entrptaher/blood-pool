# Build-and-run verification on a real Linux box

Research reports 00–25 were written from source reading. Nothing had been built or run.
This file records what was actually executed, on 2026-12-30.

## Environment

- Host: instabox sandbox `dev-2` (Firecracker VM), 16 vCPU, 32 GiB memory, Linux x86-64.
- Disk: `/data` grown from 20 GiB to 100 GiB before the work.
- Toolchains present: Node v22.23.5, Go 1.27.5, Rust 1.99.0, Python 3.13.5, Docker 29.8.2, Chromium.
- Added for this work: Clang 19.1.7 and LLD 19.1.7 (`apt-get install clang lld`).
  Blood refuses to link natively without Clang 16+.
- Services: PostgreSQL 17.12 and Redis 7 (Alpine) in Docker, data on `/data`.

## Blood toolchain

`blood-0.0.27-linux-x86_64.tar.gz` from the `anomalyco/blood` v0.0.27 release, SHA-256 verified
against the release `SHA256SUMS.txt` before extraction.

- `blood --version` → `blood 0.0.27 (#b574eb11, store vintage #b6a0044a)`
- `blood new hello && blood test && blood run` → 1 test passed, printed `hello from hello`.
- The compiler manages per-project pinned toolchains: 0.0.23, 0.0.25 and 0.0.26 were installed
  with `blood toolchain install <version>`.

## Candidate results

| Project | Language | Pinned toolchain | Command | Result |
| --- | --- | --- | --- | --- |
| anomalyco/blood | Blood | 0.0.27 | `blood test` on a new project | pass |
| danieljohnmorris/blood-jobs | Blood | 0.0.26 | `blood check`, `blood test` | check ok, 12/12 tests pass |
| Thimorrow/bloodwright | Blood | 0.0.26 | `blood check`, `blood test` | check ok, 117/118 tests pass, 1 browser test fails |
| DavideCarvalho/artery | Blood | 0.0.25 | `blood pkg fetch`, `blood check` | 15 dependencies verified, check ok |
| henriquemeireles7/bloodkit | Blood | 0.0.23 | `blood pkg fetch`, `blood check` | 10 dependencies verified, check ok |
| olostep-api/blood-sandbox | Blood | 0.0.23 | `blood check` | check ok |
| goptics/varmq | Go | n/a | `go build ./...`, `go test ./...` | build ok, all packages pass |

All repositories were cloned at their default branch on 2026-12-30; all had commits within the
previous three days.

## Findings that correct earlier assumptions

1. **varmq is a Go library** (`goptics/varmq`, 210 stars, storage-agnostic message queue for Go),
   not a JavaScript package. `npm view varmq` returns 404. Any comparison that treated varmq as a
   Node alternative to BullMQ was comparing different ecosystems.
2. **River has no v2 module.** `go get github.com/riverqueue/river/v2@latest` fails; the module is
   `github.com/riverqueue/river` at v0.51.3.
3. **Every Blood project pins an older compiler than the current release**, and the current
   compiler refuses checkouts pinned below 0.0.26 unless `BLOOD_TOOLCHAIN=<pin>` is set.
   Artery (0.0.25), bloodkit (0.0.23) and blood-sandbox (0.0.23) all need the override; blood-jobs
   and bloodwright (0.0.26) need their toolchain installed.
4. **Blood needs Clang 16+ to link.** The stock sandbox image has no Clang, so a native build
   fails until it is installed. `blood test --engine vm` is the documented workaround.
5. **bloodwright drives a real Chromium on this box.** Its suite launched a browser and 117 of 118
   tests passed; the failure was
   `playwright.a color transition on hover does not hold a click back` (BrowserError).
6. **`raihankhan-rk/bloodwright` is a fork of `Thimorrow/bloodwright`** — identical tree and the
   same head commit message. Treat them as one implementation.
7. **Artery and bloodkit need `blood pkg fetch` first.** Their lockfiles fail provenance
   verification on a fresh clone (`bsqlite` in Artery, `brotli` in bloodkit).

## What this does and does not establish

Established: every candidate in the research archive builds or typechecks today on Linux x86-64,
and the two most relevant libraries (blood-jobs, varmq) pass their own test suites.

Not established: any performance, durability or resource behaviour. Nothing here was benchmarked,
no crash or recovery was injected, and no queue was driven under load.
