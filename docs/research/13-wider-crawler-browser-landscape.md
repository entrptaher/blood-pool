# 13. Wider crawler, browser, sandbox and anti-bot landscape (Dec 2026)

Status: research only. No design, no code. Date: 2026-12-28.
Purpose: widen reports 00 to 06. They did not search enough. This report adds what they missed, corrects stale items, and adds 2026 developments. It does not repeat them.
Method: six parallel research passes (parts A1, A2, B, C, D, E/F below) using WebSearch, curl, shallow clones and `gh api` reads. Nothing was run or built.
Tags: `[read-source]` `[read-docs]` `[issue]` `[blog]` `[paper]` `[unverified]`. Numbers are marked VENDOR (seller or project measured itself), COMPETITOR (a rival measured) or INDEPENDENT (no stake). Source URLs are inline in each part.
Effort: the six passes used 780 tool calls in total (138+110+114+156+130+132). That count includes fetches and file reads, not only searches.

## 0. Headline findings (read these first)

### Landscape and incumbents
1. **Two major crawler products left or never used a durable queue like BullMQ.** Firecrawl replaced BullMQ/Redis with "NuQ", a Postgres queue (`SKIP LOCKED`, a one-minute `pg_cron` reaper, a 9-stall limit), with an optional FoundationDB backend. Crawl4AI's "job queue" is an in-process `asyncio.Queue`, and Redis holds results only (1 h TTL). Crawlee uses one file per request locally and server-side locks on Apify. See part A2.
2. **Crawlee v4 GA date is confirmed**: v4.0.0 on 2026-12-03, v4.0.1 on 12-14, v4.0.2 on 12-18. No v4.0.3 yet. New issue #4646 (Node 22 plus default `impit`: about 1.14 MB retained per request, crash near 1,800 requests at 2 GB). The #2849 lock-loss bug was fixed on the `3.x` branch only (PR #4610, 2026-12-21). The issue is still open. Whether v4 has the same bug class is not determined.
3. **Frontier correctness is bad in most frameworks.** Colly sets `IgnoreRobotsTxt = true` in `Init()`. Spider and Browsertrix default robots to off. Katana reads robots.txt as a URL source, not a gate. Scrapy never applies `Crawl-delay` (issue #892, open since 2014), and Scrapy 2.19 skipped the robots check for the second concurrent request to a host (#8297). StormCrawler follows RFC 9309 most closely.
4. **Benchmarks are almost all vendor or rival run.** Spider retracted its own Python benchmark tables in Nov 2026. A rival-run local benchmark (netweir, 2026-11-22) has Colly faster than spider-rs at every load level and spider-rs at 3x the memory. Scrapy is flat at about 1,250 pages/s from 200 in flight upward. No independent Firecrawl vs Crawl4AI vs Crawlee throughput or memory run exists. The Firecrawl `scrape-evals` repo now returns 404.

### Browser infrastructure
5. **Lightpanda independent re-runs exist** (Pawel Miech 2026-12-27 on a Raspberry Pi 5, and ComputingForgeeks). Neither re-ran the vendor 933-page crawl. One author's own edit shows part of the lead comes from skipping stylesheets by default. Independent memory ratio is about 15% of Chrome at 25 workers (355 vs 2,369 MB PSS), CPU 40 to 68% of Chrome (vendor says 15%). ScrapeOps (Dec 2026) measured 36.8% success for Lightpanda and 28.1% for Obscura.
6. **Lightpanda's panic handler aborts the whole process, and multi-client mode is one thread per connection.** One bad page kills every session in that process. This matters for any pool that shares a Blood Browser or Lightpanda process.
7. **Cloudflare Browser Run: each browser is one Containers microVM, assigned exclusively.** Paid default is 200 concurrent browsers. Cloudflare containers issue #277: `destroy()` can leave an orphan instance that keeps billing.
8. **Steel's code holds one `activeSession` per container** though its docs imply several. Camoufox's founder stepped down in Jan 2026 and all current builds are betas. Browser Use admits its own stealth sample is "not fair" by design.

### Sandboxes
9. **Daytona closed its source in June 2026** (repo archived at v0.190.0, AGPL). The control plane is not self-hostable. **Runloop is winding down** (support ended 2026-11-13). Baseten bought Blaxel. Mistral bought Koyeb. E2B's repo is now `e2b-dev/runtime`, and its Terraform/Nomad self-host was retired in Sept 2026 (single-node "Embed" remains).
10. **gVisor had a four-bug chain to host root in Dec 2026** (three in systrap, one in DirectFS; affected releases 20261019.0 to 20261109.0; fixed in 20261130.0). No CVE assigned (single blog source).
11. **Sandbox services have job-integration sharp edges**: Vercel #363 `runCommand` can run a command twice (no idempotency key); Modal #3992 children are orphaned after an exec timeout; E2B pause failures lose the sandbox (infra #3897, #3899); E2B forks leak `/dev/shm`. A queue that leases work to a sandbox must carry its own idempotency key and heartbeat.
12. Trigger.dev still uses CRIU for checkpoints (Firecracker is private beta). Firecracker v1.19.0 shipped 2026-12-17. Kata 4.0 (July 2026) made the Rust runtime default.

### Anti-bot and legal
13. **A from-scratch engine has thin, mostly negative public evidence on protected sites.** Lightpanda fails Turnstile (issue #1869, open since 2026-03). Its 1.0.0 BoringSSL bump added the X25519MLKEM768 key share and dropped the padding extension, which changed its JA4; Akamai then denied it (issue #3804). A fork named "Blood Browser Stealth" (Undetected Labs) matches Chrome 159 JA4 exactly (reviewer-checked), yet opens the same 6 of 12 protected sites as stock Blood Browser (maker's data).
14. **Impersonation tools trail Chrome.** curl-impersonate's newest target is Chrome 154, impit has 157, and Chrome stable is at 159 to 161. The classic CDP `Runtime.enable` console-getter check stopped working in Chrome 137.
15. **Legal centre of gravity moved from CFAA to DMCA 1201 and contract/tort.** Reddit's 1201 claim survived on 2026-07-31. Google dropped its SerpApi suit 2026-12-17. The Ninth Circuit held the user, not Perplexity, "accessed" Amazon. IETF aipref and Web Bot Auth are still Internet-Drafts, though Cloudflare uses Web Bot Auth in production. For EU AI training crawlers, robots.txt (RFC 9309) is the named minimum in the GPAI Code of Practice.

### Resources and Chrome pooling
16. **No browser crawler reads PSS or PSI.** Crawlee sums RSS via a once-per-second `ps` spawn. Crawl4AI reads host `psutil` memory and is not cgroup aware. scrapy-playwright sums child RSS. Kubernetes PSI metrics are GA in v1.36 but nothing in Kubernetes acts on PSI (node-condition KEP-5394 is alpha). `memory.high` never calls the OOM killer.
17. **Playwright adds `--no-sandbox` by default** (only `chromiumSandbox: true` removes it). Puppeteer does not. Both add `--disable-dev-shm-usage`. Docker's default seccomp blocks `unshare`/`CLONE_NEWUSER`, so Chrome's own sandbox fails there. Ubuntu 23.10+/24.04 restrict unprivileged userns by AppArmor, which breaks Puppeteer and Playwright browser binaries that lack a profile.
18. **Zombie leaks are small per launch and fatal later**: two `chrome_crashpad_handler` zombies per Puppeteer launch reached `pids.max=498` after about 242 launches, with only 22 MB of 256 MB RAM used (17 days of outage).
19. **Memory per page has real numbers** (single runs, one independent): a fresh context per page held PSS flat at 303 to 336 MiB over 1,000 pages; one reused page per worker grew to 906 MiB at 400 pages; whole-browser recycle took 145 ms. Headless shell via Puppeteer: 216 MB for one page, +29 MB per extra tab (Ujeebu 2026-11-19, vendor-adjacent). A new context took 3.4 ms vs 237.8 ms for browser launch and close (single forum post). The "restart every 100 to 200 pages" advice has no measurement behind it.

---

# Part A1. Classic crawlers and the request frontier


Date of research: 2026-12-28. Research only. No design advice in this file.
Crawlee 4.0.2 is covered in `docs/research/04-incumbents-bullmq-varmq-crawlee.md`. It is not repeated here.

How to read the tags:
- `[read-source]` I read the code in a shallow clone (master HEAD on 2026-12-28).
- `[read-docs]` I read the project docs, README or release notes.
- `[issue]` A GitHub issue. The number is given.
- `[blog]` A blog post. `[paper]` A paper. `[derived]` My own arithmetic. `[unverified]` I could not confirm it.
- `VENDOR` means the author of the project ran the benchmark. `INDEPENDENT` means a party with no stake in the result ran it. `ADJACENT` means a rival product author ran it (see 3.2).

Clone dir (untrusted, never built): `<research-cache>/repos8/A1/`

---

## 1. Summary table (repo facts from `gh api`, 2026-12-28)

| Project | Lang | License | Stars | Latest release | Cadence (last 12 months) | Lead contributors (commits) |
|---|---|---|---|---|---|---|
| Scrapy | Python | BSD-3 | 66.0k | 2.20.0, 2026-11-06 | 2.14.0 Jan; 2.17 Jul 7; 2.18 Aug 20; 2.19 Sep 10; 2.20 Nov 6 | pablohoffman 2148, wRAR 1462, dangra 1125, kmike 881, Gallaecio 628 |
| scrapy-playwright | Python | BSD-3 | 1.5k | 0.0.48, 2026-07-10 | about 1 per 1 to 5 months, still 0.0.x | elacuesta (maintainer in issue threads) |
| scrapy-redis | Python | MIT | 5.7k | 0.9.1, 2024-07-06 | no release for 17 months; commits in Dec 2026 | rmax + a few new contributors |
| Frontera | Python | BSD-3 | 1.3k | v0.8.1, 2019-04-05 | last push 2025-06-06 (CI fix) | none active |
| scrapy-cluster | Python | MIT | 1.2k | v1.2.1, 2018-01-23 | archived, last push 2023-11-07 | none |
| Colly | Go | Apache-2.0 | 25.6k | tag v2.3.0, 2025-12-04 (GitHub Release page still shows v2.2.0, 2025-03-27) | 5 years with no release, then 2 in 2025; master commits continue | asciimoo 439, WGH- 43 |
| Katana | Go | MIT | 18.1k | v1.9.0, 2026-12-02 | monthly: 1.6.1 May; 1.7 Aug; 1.8 Oct; 1.9 Dec | Mzack9999 398, dogancanbakir 326, hakarrr 115 (+ bot) |
| Spider (spider-rs) | Rust | MIT | 2.9k | v2.55.0, 2026-12-28 | several patch releases per week | j-mendez 2255 of about 2330 total |
| Browsertrix Crawler | TS/Node | AGPL-3.0 | 1.2k | v1.16.0-beta.0, 2026-12-19 (stable 1.15.6, Dec 11) | about 2 to 4 per month | ikreymer 588, tw4l 66, mistydemeo 49 |
| Browsertrix (app, k8s) | Python | AGPL-3.0 | 518 | v1.27.3, 2026-12-17 | about weekly | Webrecorder team |
| Apache StormCrawler | Java | Apache-2.0 | 1.0k | 4.0.0, 2026-11-16 | 3.5.1 Jan; 3.6.0 May; 3.7.0 Jul; 4.0.0 Nov | jnioche 1748, rzo1 190 |
| URL Frontier | Java | Apache-2.0 | 69 | 2.6, 2026-08-19 | 2.4 Sep 2024; 2.5 Oct 2025; 2.6 Aug 2026 | small group (NLnet funded) |
| crawler-commons | Java | Apache-2.0 | 261 | 1.6, 2025-12-04 | about 1 to 2 per year | Nutch and StormCrawler developers |
| Heritrix 3 | Java | Apache-2.0 | 3.4k | 3.20.0, 2026-12-15 | monthly: 3.17.1 Sep; 3.18 Oct; 3.19 Nov; 3.20 Dec | ato 888, nlevitt 794, anjackson 201 |
| Apache Nutch | Java | Apache-2.0 | 3.3k | 1.23, 2026-09-08 (1.22 was 2026-02-12) | about 2 per year | Apache PMC |

Sources: `https://github.com/<owner>/<repo>` for each row (repo API data) [read-docs]. Nutch dates: https://nutch.apache.org/news/nutch-1.23-release/ [read-docs]. Colly tag: https://proxy.golang.org/github.com/gocolly/colly/v2/@latest [read-docs].

Bus factor notes:
- Spider: one person wrote about 97 percent of the commits. He also runs the commercial spider.cloud [read-docs, repo contributors API].
- Colly: the owner wrote in issue #840 (open, 2025-03-19) "I have nearly zero time to work on Colly nowadays" and asked for maintainers [issue] https://github.com/gocolly/colly/issues/840.
- Katana: ProjectDiscovery staff. Most commits are by 3 people plus dependabot [read-docs].
- Scrapy: 4 to 5 active maintainers (wRAR, Gallaecio, elacuesta, kmike). Zyte (ex-Scrapinghub) publishes the release blog. Employer of each maintainer: [unverified].
- Frontera and scrapy-cluster: dead. scrapy-cluster is archived [read-docs].

---

## 2. Per-project notes

### 2.1 Scrapy 2.20 (https://github.com/scrapy/scrapy)

Design summary:
- Process model: one process, one event loop, one engine. Default is the Twisted asyncio reactor (`TWISTED_REACTOR = AsyncioSelectorReactor`) [read-source `scrapy/settings/default_settings.py`].
- New in 2.15 (still "experimental" in the docs): run with no Twisted reactor (`TWISTED_REACTOR_ENABLED=False`). Then aiohttp is the default HTTP handler. 2.19 made aiohttp the default for that mode [read-docs `docs/topics/asyncio.rst`, `docs/news.rst`].
- 2.20.0 deprecates non-asyncio Twisted reactors [read-docs `docs/news.rst`].
- 2.14.0 (2026-01-05) moved much of the internals from Deferreds to coroutines [blog] https://www.zyte.com/blog/scrapy-in-2026-modern-async-crawling/.
- 2.19 added a `RemoteControl` extension (HTTP control of a running crawl) used by a "Scrapy MCP server" [read-docs `docs/news.rst`].
- Frontier = `Scheduler` plus priority queues plus dupefilter [read-source `scrapy/core/scheduler.py`, `pqueues.py`, `dupefilters.py`].
  - Memory priority queue by default. With `JOBDIR`, a disk queue (pickle files, one directory per priority) is added. Unpicklable requests stay in memory [read-source `scheduler.py` docstring].
  - Order is LIFO (depth-first) by default. Breadth-first needs 3 settings [read-source].
  - Default `SCHEDULER_PRIORITY_QUEUE = DownloaderAwarePriorityQueue`: it dequeues from the domain slot with the fewest active downloads. One sub-queue per slot, a directory per slot on disk [read-source `default_settings.py:620`, `pqueues.py:329`].
- Downloader slots: key = hostname by default (or IP if `CONCURRENT_REQUESTS_PER_IP`). Each `Slot` has `concurrency`, `delay`, `jitter`, `active`, `queue`, `transferring` [read-source `core/downloader/__init__.py`]. Defaults: `CONCURRENT_REQUESTS=16`, `PER_DOMAIN=8`, `DOWNLOAD_DELAY=0`, jitter 0.5 [read-source].
- Dedupe: `RFPDupeFilter` keeps a Python `set` of SHA-1 fingerprints in memory. With `JOBDIR` it appends to `requests.seen` (2-byte length + bytes) [read-source `dupefilters.py`]. Exact, not probabilistic.
- Fingerprint = SHA-1 of canonical URL + method + body. Headers and fragment are ignored by default. 2.20 adds `download_handler` to the hash [read-source `utils/request.py`].
- Memory cost of the seen set: about 80 to 100 bytes per URL in CPython (20-byte bytes object plus set slot). This is my estimate [derived/unverified]. 100M URLs would then need roughly 8 to 10 GB.
- Storage: none built in for the frontier. Items go to feed exports or pipelines. The disk queue is pickle files.

Strengths:
- Best documented request pipeline: scheduler, downloader middlewares, spider middlewares, signals, stats [read-docs].
- Pluggable: `SCHEDULER`, `DUPEFILTER_CLASS`, `SCHEDULER_PRIORITY_QUEUE`, `REQUEST_FINGERPRINTER_CLASS`, `ROBOTSTXT_PARSER` [read-source].
- Active security work. 2.20.0 added a default cap on response bytes held in memory (`RESPONSE_MAX_ACTIVE_SIZE`, CVE-2017-14158) and a limit on chained content codings [read-docs `news.rst`].

Weaknesses and sharp edges (all [issue] unless noted):
- Unsafe defaults. `DOWNLOAD_DELAY=0`, `ROBOTSTXT_OBEY=False`. #6597 (open): a site owner saw 38,000 requests in 17 minutes and kept receiving them after a 429 https://github.com/scrapy/scrapy/issues/6597.
- No backoff on 429. #6660 (open meta-bug "Better rate-limiting") collects the open requests https://github.com/scrapy/scrapy/issues/6660.
- `Crawl-delay` is not applied. #892 has been open since 2014 https://github.com/scrapy/scrapy/issues/892. The parser classes expose `crawl_delay()`, but no code calls it (grep over `scrapy/`) [read-source].
- Slot concurrency was not enforced under the asyncio reactor when delay is 0. #8256 (closed 2026-10-01): with limit 2, 18 requests ran at once https://github.com/scrapy/scrapy/issues/8256. Also #6982 (closed 2026-07-31): one slot took all `CONCURRENT_REQUESTS`.
- robots.txt failed open for the 2nd and later concurrent request to a host. #8297 (closed 2026-10-21, Scrapy 2.19) https://github.com/scrapy/scrapy/issues/8297.
- `JOBDIR` only survives a clean stop. #7978 (open): a crash, double Ctrl-C or power loss can lose or corrupt the queue and in-flight requests https://github.com/scrapy/scrapy/issues/7978.
- Single process. In-process CPU is the limit (see 3.2: flat at about 1,250 pages/s from 200 to 500 in flight).
- Long crawls run out of memory when "the crawl discovers requests faster than it downloads them" [read-docs `docs/topics/optimize.rst`].

scrapy-playwright (https://github.com/scrapy-plugins/scrapy-playwright, 0.0.48, 2026-07-10):
- Download handler. One Playwright browser per crawl. Contexts are named in `PLAYWRIGHT_CONTEXTS` or created on demand with `playwright_context_kwargs` [read-docs `docs/contexts.rst`].
- `PLAYWRIGHT_MAX_PAGES_PER_CONTEXT` defaults to `CONCURRENT_REQUESTS`. `PLAYWRIGHT_MAX_CONTEXTS` caps contexts [read-source `handler.py:136-153`].
- A page you request with `playwright_include_page` must be closed by you. If not, it counts against the limit and "the crawl freezes once the limit is reached" [read-docs `docs/pages.rst`].
- Scrapy's memory extension does not see the browser process. A replacement extension needs `psutil` and does not work on Windows [read-docs `docs/memusage.rst`].
- 0.0.4x added pluggable browser providers (patchright, camoufox) [read-docs `docs/providers.rst`].
- Issues: #325 "RAM spikes on Timeout" (80 to 100 MB per timeout, closed as a Playwright bug) https://github.com/scrapy-plugins/scrapy-playwright/issues/325. #316 (open) jobs die with no log line; the maintainer suspected the request and response loggers kept references https://github.com/scrapy-plugins/scrapy-playwright/issues/316. #331 lost Playwright process makes the crawl hang. #350 "Page not release correctly". #371 (closed 2026-06) `ERR_ABORTED` that is not a real download waits forever, no timeout https://github.com/scrapy-plugins/scrapy-playwright/issues/371. #62 (open since 2022) no clean shutdown on SIGINT.
- Known limits: no per-request `proxy` meta, and the `headers_received` and `bytes_received` signals do not fire [read-docs `docs/issues.rst`].
- The repo has a handler benchmark script (`benchmarks/benchmark.py`) but no published numbers [read-source].

Distributed add-ons:
- scrapy-redis: Redis list, sorted set or stack as the scheduler queue. Dupefilter uses a Redis set of fingerprints [read-source]. `PriorityQueue.pop` is ZRANGE plus ZREMRANGEBYRANK in one MULTI. It removes the item at once. There is no lease and no ack, so a worker crash loses that request [read-source `queue.py:112-140`]. Issue #305 (open): async `start()` does not work with new Scrapy [issue]. Activity in Dec 2026 is mostly process work for coding agents (#346, #354) [read-docs].
- Frontera: last release 2019, last push 2025-06 [read-docs].
- scrapy-cluster: Redis + Kafka design, archived [read-docs] https://github.com/istresearch/scrapy-cluster.

### 2.2 Colly (https://github.com/gocolly/colly)

Design summary:
- Library, not a framework. A `Collector` with callbacks (`OnHTML`, `OnResponse`, `OnError`). Goroutine per request when `Async` is on. Go `net/http` underneath [read-source `colly.go`].
- Storage interface has 5 methods: `Init`, `Visited`, `IsVisited`, `Cookies`, `SetCookies`. Default is an in-memory map of `uint64` [read-source `storage/storage.go`]. The key is FNV-1a 64-bit of the normalised URL plus body [read-source `colly.go:1705`]. Normalisation is only a re-parse (`url.Parse().String()`), no query sort.
- Collision chance of a 64-bit hash: expected colliding pairs is about n squared over 2^65. At 1e8 URLs that is 0.0003. At 1e9 it is 0.03. At 1e10 it is about 2.7 [derived].
- Queue (`colly/queue`): worker threads pull from a `Storage`. Default `InMemoryQueueStorage{MaxSize: 100000}`. When full, `AddRequest` returns `ErrQueueFull` and the URL is discarded [read-source `queue/queue.go:60,236`]. Redis, SQLite and Mongo storage backends live in other repos [unverified, not opened].
- `LimitRule{DomainRegexp|DomainGlob, Delay, RandomDelay, Parallelism}` with a channel as semaphore per rule [read-source `http_backend.go:52-120`].
- No built-in retry policy. `Request.Retry()` exists for you to call [read-source `request.go:157`]. No sitemap support in core (example `_examples/shopify_sitemap`).

Strengths: small API, fast (see 3.2), cheap memory per in-flight request.
Weaknesses:
- Robots.txt is OFF by default: `c.IgnoreRobotsTxt = true` in `Init()` [read-source `colly.go:515`]. #614 "Robots.txt respect should be ON by default" is open since 2021 https://github.com/gocolly/colly/issues/614.
- Robots rules cached forever per host, no size cap (#608 open) [issue]. `Crawl-delay` is not read (no match in code) [read-source].
- #902 (closed 2026-06-17): robots query strings were re-sorted, which bypassed Disallow rules that contain a query [issue] https://github.com/gocolly/colly/issues/902.
- Maintenance: owner asks for help (#840). Release process lags master by months [issue/read-docs]. `CHANGELOG.md` stops at 2.1.0 (2020) [read-source].
- Claim in README: "Fast (>1k request/sec on a single core)" [read-docs] VENDOR, no method given.

### 2.3 Katana (https://github.com/projectdiscovery/katana)

Purpose: a security recon crawler (endpoint discovery), not a data-extraction framework.
Design summary:
- Three engines: standard (Go HTTP), hybrid, headless (Chromium through ProjectDiscovery's fork of go-rod) [read-source `pkg/engine/*`, `go.mod`]. `-headless` is still labelled "experimental" in the help [read-docs].
- `-browser-agents` runs up to 8 isolated Chrome instances [read-docs README].
- Frontier: an in-process queue with 3 strategies: depth-first (default), breadth-first, priority [read-docs `-s`; `pkg/utils/queue`].
- Dedupe: `hmap` hybrid map (memory, spills to disk) keyed by the URL string. The code comment says "no normalization is performed" in the simple filter. A separate `dedupeKey` can strip query values, fingerprint similar URLs and add method plus body [read-source `pkg/utils/filters/simple.go`, `engine/common/base.go:301`].
- Resume: JSON checkpoint with pending requests and visited URLs per seed [read-source `engine/common/checkpoint.go`]; `-resume` flag [read-docs].
- Scope: `-field-scope` (`dn`, `rdn` default, `fqdn`), regex in and out of scope [read-docs].
- Rate limits: global `-rl` default 150 req/s, per-host `-hrl`, per-minute variants, `-delay`, concurrency 10. Token bucket from `projectdiscovery/ratelimit` [read-docs, `go.mod`].
- Retries: `-retry` default 1. `Retry-After` is honoured but capped at 30 s [read-source `retry_transient.go:21`].
- Headless extras: SPA route extraction, auto-login, captcha solving through an external service, DOM-similarity budgets [read-docs README].

Robots: not a gate. `-kf robotstxt` reads robots.txt and crawls the Disallow paths, as a source of URLs. `TODOS.md` lists "Respect robots.txt for headless" as an open item [read-docs, read-source `pkg/engine/headless/TODOS.md`].
Weaknesses: the 2026-12 issue list shows many correctness bugs: #2463 throttled pages counted as successes; #2130 nested sitemaps fetched repeatedly; #2228 `-max-response-size` not enforced for headless output; #1897 jsluice memory blowup [issue] https://github.com/projectdiscovery/katana/issues/2463. No published throughput or memory numbers found [unverified].

### 2.4 Spider (spider-rs/spider) and spider.cloud

Design summary [read-source `spider/Cargo.toml`, `spider/src/*`]:
- Library, CLI, worker, MCP server and agent crates in one workspace. Tokio plus reqwest. Default features include `io_uring`, `tcp_fastopen`, `splice`, `numa`, `zero_copy`, `adaptive_concurrency`, `priority_frontier`, `auto_throttle`, `etag_cache`, `warc`.
- `website.rs` is 20,443 lines in one file [read-source]. This signals a monolith.
- Dedupe: `ListBucket` = exact hash set, with an mmap bloom filter as a negative cache in front. Comment: "zero false positives at the ListBucket API level" [read-source `utils/bloom.rs`]. Visited set can spill to disk through sqlx (`disk` feature).
- URL keys use `CaseInsensitiveString`, so `/A` and `/a` collapse into one URL [read-source `utils/frontier.rs`]. This is wrong for case-sensitive paths.
- `UrlFrontier`: a `BinaryHeap` with priority, plus optional domain round-robin [read-source `utils/frontier.rs`]. In-memory.
- Throttle: per-domain EMA of latency (alpha 0.15, LRU 10,000 domains), "inspired by Scrapy's AUTOTHROTTLE" [read-source `utils/auto_throttle.rs`]. Backoff: exponential with full jitter [read-source `utils/backoff.rs`].
- Robots: `respect_robots_txt` is `false` by default (test asserts `!config.respect_robots_txt`) [read-source `configuration.rs:3809`]. When on, it reads Crawl-delay and caps it at 60 s [read-source `website.rs:3173`]. Robots cache: 10,000 entries, 16 MiB, 512 KiB per body [read-source `utils/robots_cache.rs`].
- Browser: Chrome through CDP (`chromey` crate) with a tab pool [read-source].
- Scale-out: `spider_worker` hosts you run yourself (port 3030) [read-docs].

Licensing and price: crate is MIT. Cloud: "pay as you go ... Unlimited from $40 a month" [read-docs README]. The README pushes the cloud: its `Smart` mode sends each request through Spider proxies and hands failed fetches to the scrape API [read-docs].

Benchmarks and who ran them (all VENDOR; see 3.1).
Weaknesses: single maintainer who also sells the cloud; vendor-run benchmarks; earlier published tables were withdrawn (below).

### 2.5 Browsertrix Crawler (https://github.com/webrecorder/browsertrix-crawler)

Purpose: archival crawling. Output is WARC and WACZ. It records what the browser did [read-docs].
Design summary:
- One Node process drives one Chrome through `puppeteer-core` (v25). `--workers N` (default 1) makes N pages (tabs) in that one browser [read-source `util/worker.ts`, `package.json`]. A page is reused up to `MAX_REUSE = 5` times when the next URL has the same origin [read-source `worker.ts:12,128`].
- State is in Redis (ioredis), one set of keys per crawl id [read-source `util/state.ts`]:
  - `:q` sorted set (frontier), score = depth + extraHops*MAX_DEPTH + retry*MAX_DEPTH*2. Lowest score first.
  - `:s` set of seen URLs (exact). `:p` hash of pending (in-flight) items. `:d` done count. `:f` failed list. `:e` errors. `:r` robots cache.
  - Lua scripts do atomic ops: `addqueue` (limit check, SADD, ZADD), `getnext` (ZPOPMIN then HSET pending), `markstarted` (SETEX a lease key), `requeue` and `requeuefailed` with retry counters [read-source `state.ts:944-1082`].
  - So several crawler pods can share one Redis queue and a crashed pod's pending entries are re-queued when the lease key expires.
- Dedupe: URLs are normalised with the npm `normalize-url` library (sorted query, no hash strip) [read-source `util/normalize.ts`]. Since 1.12, content-hash dedupe writes WARC `revisit` records. A cross-crawl index lives in an external Redis or Kvrocks [read-docs `docs/user-guide/dedupe.md`].
- Page limits: `--limit`, `--sizeLimit`, `--timeLimit`, `--diskUtilization`, `--maxPageLimit` [read-docs/read-source `argParser.ts`].
- Rate limits and blocks: pages with 403, 429, 503 (or regex hits such as an Incapsula marker) are not archived and are retried 4 times. `Retry-After` is honoured. A threshold can end the crawl with exit code 18 so an external supervisor can back off [read-docs `docs/user-guide/rate-limits.md`]. The limits are global, not per domain (same doc).
- No per-host delay. `--delay` is a global wait after each page [read-source `argParser.ts:428`].
- Crash handling: the crawler does NOT restart the browser. A browser crash ends the crawl with a special exit code and state is saved; a supervisor must restart it [issue #938, open, 2025-12-12, quote: "exiting with a specific error code, and assuming that the crawler container will be restarted"] https://github.com/webrecorder/browsertrix-crawler/issues/938. `--restartsOnError` only changes the exit code to 0 [read-source `crawler.ts:438`]. `--saveState partial` saves queue state on interrupt, every 300 s with `always` [read-source].
- Proxy: HTTP, SOCKS5, SSH. Authentication for HTTP proxies is not supported, because the browser does not support it [read-docs `proxies.md`].
- Kubernetes: the product `webrecorder/browsertrix` runs each crawl as pods plus a Redis pod per crawl, driven by a Metacontroller-style sync hook (`MCSyncData`). It scales browser windows per pod and raises memory by 1.2x when use exceeds 90 percent. Exit code 137 or OOMKilled is handled [read-source `backend/btrixcloud/operator/crawls.py`].
- Robots: opt-in (`--useRobots`, default false). Fetches `/robots.txt`, keeps only the first 100,000 bytes, and treats every non-200 status (4xx and 5xx) as "empty rules = allow all". Cache is an LRU of 100 entries in Redis [read-source `util/robots.ts`]. This differs from RFC 9309 for 5xx.

Strengths: durable, shared, atomic frontier in Redis; WARC fidelity; clear exit codes; rate-limit detection.
Weaknesses:
- AGPL-3.0. Copyleft applies to network use [read-docs].
- #909 (closed 2025-11): "JavaScript heap out of memory" in long crawls https://github.com/webrecorder/browsertrix-crawler/issues/909. #927 (open): one bad page crashes the browser (exit code 10) and the remaining seeds are skipped. #891 browser stuck in CDP on broken JS. #769 "Crawler exit stuck" (open). #776 `--sizeLimit` behaviour [issue].
- Release notes show an earlier switch from Playwright back to Puppeteer for "memory issues" (#298) [blog/search snippet, unverified].
- No published benchmarks found [unverified].

### 2.6 Apache StormCrawler and URL Frontier

StormCrawler 4.0.0 (2026-11-16) needs Apache Storm 3.2 and Java 25. It removed Selenium, the Apache HttpClient protocol and CloudSearch [read-docs release notes https://github.com/apache/stormcrawler/releases/tag/stormcrawler-4.0.0]. The notes say 4 CVEs were fixed in 3.0 to 3.7 and "found by the ASF using Claude agents" (robots.txt redirects followed to any host, cookies sent to any host, SQL metadata injection) [read-docs].

Design summary [read-docs `docs/src/main/asciidoc/*.adoc`; read-source]:
- Stream topology on Apache Storm: Spout (gets URLs from the frontier) then URLPartitioner (by host, domain or IP) then FetcherBolt then parsers (JSoup, Tika, Sitemap, Feed) then indexer then StatusUpdater, which feeds back to the frontier.
- The frontier is a storage backend, not a part of the crawler: OpenSearch (`AggregationSpout`), Solr, SQL, or an external URLFrontier service. There is no Kafka module in the repo (grep, 2026-12-28) [read-source].
- OpenSearch status index: one document per URL, id = hash of URL. A new URL uses `create`, so a duplicate fails atomically. This is exact dedupe in the store. A local Caffeine cache (`maximumSize=10000, expireAfterAccess=1h`) skips most repeat writes [read-source `opensearch/.../StatusUpdaterBolt.java:263-274`, `AbstractStatusUpdaterBolt.java:66`].
- Spout query: terms aggregation on the partition field (host) with `top_hits` per bucket and a diversified sampler. So each query returns a few URLs for many hosts [read-source `AggregationSpout.java:107-177`].
- Politeness: FetcherBolt keeps queues per host, domain or IP (`fetcher.queue.mode: byHost`). A queue releases a URL only when `fetcher.server.delay` (default 1.0 s) has passed. Default 10 fetch threads, 1 thread per queue [read-source `crawler-default.yaml`; read-docs `internals.adoc`]. 4.0 keeps queues ordered by next fetch time (#2132).
- Fetch scheduling: `DefaultScheduler` and `AdaptiveScheduler` set the next fetch date. A fetch error is retried after 120 min. After 3 errors the status becomes ERROR [read-source `crawler-default.yaml:455-470`].
- Robots: `HttpRobotRulesParser` follows RFC 9309: up to 5 redirects; 200 parses; 403 allow by default (configurable); 429 and 5xx are "forbid all" and not cached; `http.robots.5xx.allow` can flip that [read-source `HttpRobotRulesParser.java:276-380`]. `Crawl-delay` is read; `fetcher.max.crawl.delay` default 30 s [read-source `FetcherBolt.java:475`]. A `RobotsFilter` URL filter exists but the docs warn it is for small crawls [read-docs].
- Sitemaps: `SiteMapParserBolt` acts as a filter on `isSitemap=true` [read-docs].

URL Frontier (https://github.com/crawler-commons/url-frontier, 2.6, 2026-08-19):
- A gRPC API plus a reference service. Clients: StormCrawler; Heritrix and Scrapy listed as possible [read-docs README].
- Concepts: queue key (host, domain, IP or anything), crawl id (namespace), `GetURLs` (returns "in transit" URLs with a `delay_requestable` lease), `PutURLs`, `PutDiscovered` (batched; created only if unknown), `SetDelay`, `BlockQueueUntil`, `SetCrawlLimit`. Priority is the `refetchable_from_date`. Robots and URL filtering are out of scope [read-docs `API/README.md`].
- Backends in the repo: in-memory, RocksDB, sharded RocksDB, plus a cluster mode with heartbeats [read-source `service/.../`].

Strengths: the only open frontier with a language-neutral API; per-queue politeness built in.
Weaknesses: needs a Storm cluster (heavy ops); Java only; 4.0 breaks config and needs Java 25.

Benchmark claims:
- "StormCrawler is 60 percent more efficient than Nutch" from the maintainer's own comparison (repo `DigitalPebble/stormcrawlerfight`, 2017). The author warns it may reflect a Hadoop misconfiguration [blog, VENDOR, 2017] (found by search; not re-opened).
- No recent independent benchmark [unverified].

### 2.7 Heritrix, Nutch, Common Crawl (large-scale references)

Heritrix 3 (https://github.com/internetarchive/heritrix3, 3.20.0):
- Archival crawler. Per-host (or SURT-authority) work queues in Berkeley DB; exact URI uniqueness filter in BDB (`BdbUriUniqFilter`) [read-source `engine/.../frontier/`, profile `profile-crawler-beans.cxml`].
- Politeness defaults: `delayFactor 5.0`, `minDelayMs 3000`, `maxDelayMs 30000`, `respectCrawlDelayUpToSeconds 300`, robots validity 86,400 s [read-source profile]. Retries: `maxRetries 30`, `retryDelaySeconds 900`. Queue budget: `balanceReplenishAmount 3000`, `errorPenaltyAmount 100` [read-source `AbstractFrontier.java:105-116`, `WorkQueueFrontier.java:120-143`].
- Robots body cap `MAX_SIZE = 500*1024` [read-source `Robotstxt.java:48`], same as RFC 9309 minimum.
- 3.20.0 (2026-12-15) added a `BrowserProcessor` with Selenium Grid support and replay of sub-resources from earlier WARCs [read-docs release notes]. Classic crawler now drives browsers.

Apache Nutch 1.x (https://nutch.apache.org): batch cycle inject, generate, fetch, parse, updatedb on Hadoop with a CrawlDb. 1.23 (2026-09-08) needs JDK 17 and Hadoop 3.5 [read-docs]. Uses crawler-commons robots parser [read-docs].

Common Crawl: CCBot is "a Nutch-based web crawler that makes use of the Apache Hadoop project". "We obey the Crawl-delay parameter". "By default our crawler waits few seconds before sending the next request to the same site." It "uses an adaptive back-off algorithm" [read-docs https://commoncrawl.org/faq]. News crawl uses StormCrawler [read-docs https://commoncrawl.org/news-crawl]. Archive size Nov 2026: 2.2 billion pages, 382 TiB [blog, search snippet].

crawler-commons `SimpleRobotRulesParser.failedFetch`: 4xx allow all, 5xx and 3xx-loop "allow none" with deferred visits. Parsing limit is left to the caller [read-source `SimpleRobotRulesParser.java:695-735`].

### 2.8 Newcomers (2026), low maturity

| Project | Facts | Maturity |
|---|---|---|
| netweir | "Scrapy API on a Rust core", Python. AGPL-3.0, created 2026-10-09 [read-docs https://github.com/netweir/netweir] | 19 stars |
| kumo (wihlarkop) | "Scrapy for Rust"; Redis frontier behind a feature flag; v0.6.0 2026-12-14 [read-docs] | 11 stars, MIT |
| Argus (dedsecrattle) | Rust; Redis Streams plus Redis seen set [read-docs, search snippet] | 1 star |
| hmza-hb/crawler | Go; Postgres queue, `SKIP LOCKED`, RFC 9309 parser, lease recovery; v1.1.0 2026-11-11 [read-docs] | 6 stars, MIT |
| Scrapling | Python, BSD-3, 110.8k stars, v0.5.4 2026-12-13 [read-docs] (likely covered by another section) | high stars, young |
| Firecrawl, Crawl4AI | AGPL-3.0 224.8k stars; Apache-2.0 89.5k stars [read-docs] (other section) | |
| fastCRW, Firecrawl Local, OpenSpider | Claims on a promotional blog. I did not verify them [unverified] | |

---

## 3. Benchmarks

### 3.1 Spider claims (all VENDOR)

| Claim | Who ran it, when, workload | Status |
|---|---|---|
| spider 150,387 pages vs scrapy 49,598 vs crawlee 18,779 on `espn.com`, "Mac M1" | Spider author, in the `spider-rs` PyPI page (0.0.57) and older README [read-docs https://pypi.org/project/spider-rs/]. Live site, different page counts and times per tool ("1m", "1h", "30m"). Not the same workload | VENDOR. Not reproducible. The page count differs per tool, so it is not a throughput comparison |
| Rust crate 185 pages: 73 ms (M1 Max) vs Colly about 32 s | Older crate README [read-docs via search] | VENDOR. 185 pages. Startup dominated |
| 74 pages/s over 1,000 URLs; 99.9 percent success; vs Firecrawl 16, Crawl4AI 12 | Spider, Feb 2026, one `c6i.4xlarge`, 400 static + 350 SPA + 250 protected URLs; Spider and Firecrawl through cloud APIs [blog https://spider.cloud/blog/firecrawl-vs-crawl4ai-vs-spider-honest-benchmark/] | VENDOR. "We make Spider and designed the test." |
| Tables vs "a Python crawler" in the Rust-vs-Python post | Spider says the Feb 2026 tables were removed, because "we never published the program or the page list" (page updated 2026-11-17) [blog https://spider.cloud/blog/rust-vs-python-web-scraping-why-we-rewrote-everything/] | Withdrawn by the vendor |
| 100,000 loopback pages in 3.9 s (25,400 pages/s median of 3) on M1 Max | `benches/BENCHMARKS.md`, 2026-12-01; server in the same process; "the machine was busy" [read-docs] | VENDOR. Honest method. Tests loopback only |

### 3.2 Third-party-style benchmark with Scrapy, Colly, Spider, Crawlee (ADJACENT)

Source: `bench/results/2026-11-22-GPK/crawl.md` in https://github.com/netweir/netweir [read-docs]. Run by the netweir author (a rival Scrapy-like product, AGPL, 19 stars). Method: local server, 100 sites x 100 pages, 50 ms per answer, 8 per site, M2 Max 12 cores, 3 runs, median. Versions: colly 2.3.0, scrapy 2.20.0, spider-rs 2.53.9, crawlee (Python) 1.11.1. Correctness is checked (wrong, missing, twice). PR #373 made it re-runnable [issue/read-docs].

| In flight | Scrapy pages/s | Colly | spider-rs | Crawlee (Py) | netweir |
|--:|--:|--:|--:|--:|--:|
| 10 | 174 | 188 | 119 | 176 | 191 |
| 50 | 748 | 935 | 690 | 839 | 944 |
| 100 | 1,216 | 1,851 | 1,313 | 1,499 | 1,853 |
| 200 | 1,258 | 3,634 | 2,920 | 1,656 | 3,339 |
| 500 | 1,247 | 8,449 | 5,844 | 1,796 | 7,357 |

Peak memory at 500 in flight: Scrapy 149 MB, Colly 131 MB, spider-rs 396 MB, Crawlee 298 MB, netweir 146 MB.

What this shows:
- Scrapy is CPU-bound in one process from about 100 in flight (flat near 1,250 pages/s). Its latency p50 grows from 65 ms to 280 ms.
- Colly is the fastest on this workload. spider-rs is slower than Colly at every level and uses about 3x the memory. This contradicts Spider's "faster than Colly" framing, but only on loopback with 50 ms answers.
- Conflict of interest: the author benefits from the Scrapy result because his product is a Scrapy-compatible fix. A rerun by him landed within 12 percent of his own table [read-docs `bench/README.md`]. No other party has reproduced it [unverified].
- A search result also quotes a "turbo-surf" harness with Scrapy and Colly near 0.4 pages/s. That harness starts a new process per crawl, so the number measures startup, not the engine [read-docs via search, README of miaskiewicz/turbo-surf; not opened].

### 3.3 Large-scale and academic numbers

| Source | Result | Flag |
|---|---|---|
| BUbiNG paper (Boldi, Marino, Santini, Vigna, 2016) https://arxiv.org/abs/1601.06919 | 40,600 pages/s on 4 machines (64 cores, 64 GB each) in vitro; Heritrix and Nutch said to be 1 to 2 orders of magnitude slower. Nutch on ClueWeb09: 755 pages/s on 100 Hadoop machines (from the paper's text). Heritrix on ClueWeb12: about 38.6 pages/s per machine [paper] | Authors of BUbiNG ran their own comparison. VENDOR-like. The Nutch and Heritrix numbers come from other published crawls, not a same-hardware test |
| IRLbot (Lee et al., WWW 2008, TWeb 2009) https://s1.irl.cs.tamu.edu/people/hsin-tsang/papers/tweb2009.pdf | 6.3 billion pages in 41 days on a single server; DRUM disk structure for URL-seen checks [paper, from search snippet] | Authors' own |
| Andrew Chan, "Crawling a billion web pages in just over 24 hours" (2025-07) https://andrewkchan.dev/posts/crawler.html | 1.005 billion pages, 12 x `i7i.4xlarge` (16 vCPU, 128 GB), about 25.5 h, $462. Redis per node, 9 fetcher + 6 parser processes. Bloom filter for seen URLs. 70 s minimum delay per domain. Seed: top 1M domains. SSL took about 25 percent of CPU. Frontier memory was the main failure [blog] | INDEPENDENT hobby run, one person, one workload (seed list only, no DNS stress) |
| StormCrawler vs Nutch (Nioche, 2017, `stormcrawlerfight`) | "60 percent more efficient" [blog via search, not opened] | VENDOR, 9 years old |

No same-hardware benchmark that covers Scrapy, StormCrawler, Heritrix, Nutch and Browsertrix was found [unverified].

---

## 4. "Beats X at Y" claims

| Project | Claim | Evidence | Verdict |
|---|---|---|---|
| Spider | Faster than Scrapy and Crawlee (espn.com table) | Only its own, with different page counts | Vendor only. Not usable |
| Spider | Faster than Colly (crate README, 185 pages) | Only its own | Vendor only |
| Spider | Faster than Colly on loopback | netweir table: Colly 8,449 vs spider-rs 5,844 at 500 in flight | Contradicted by an ADJACENT run |
| Spider | 74 pages/s and 99.9 percent success vs Firecrawl and Crawl4AI | Own run, Feb 2026 | Vendor only |
| Colly | ">1k requests/s on a single core" | Own README. netweir shows 1,851 pages/s at 100 in flight on a 12-core machine | Plausible; method unstated |
| Scrapy AutoThrottle | Better than small delay plus a concurrency cap, because errors return fast | Argument in docs, no data [read-docs] | Design reasoning only |
| StormCrawler | 60 percent more efficient than Nutch | Maintainer, 2017 | Vendor, old |
| BUbiNG | 1 to 2 orders of magnitude faster than Heritrix and Nutch | Own paper, 2016 | Author-run |
| netweir | Faster than Scrapy | Own bench, 12 percent rerun spread | ADJACENT; no third-party rerun |
| Browsertrix | Faithful capture of browser behaviour | Design (CDP capture), no benchmark [read-docs] | Not measured |
| Katana | "Fast" crawling | No numbers published | No evidence |

---

## 5. Frontier design facts

### 5.1 Dedupe and URL normalisation

| System | Key | Exact or probabilistic | Normalisation | Where it lives |
|---|---|---|---|---|
| Scrapy | SHA-1 of canonical URL + method + body | Exact (set) | `w3lib.canonicalize_url`: lowercase host, sort query args, uppercase percent codes, drop fragment, resolve dot segments, normalise IPv6 (w3lib 2.5+) [read-source docstring] | Process memory; `requests.seen` file with `JOBDIR` |
| scrapy-redis | Same fingerprint | Exact | Same | Redis set |
| Colly | FNV-1a 64-bit of re-parsed URL + body | Hash only, 64-bit | `url.Parse().String()` only | Memory map; pluggable `Storage` |
| Katana | URL string (optional: strip query, similarity fingerprint) | Exact | None in the simple filter | `hmap` memory then disk |
| Spider | Case-insensitive URL string | Exact, with mmap bloom as negative cache | Case folding | Memory; optional disk (sqlx) |
| Browsertrix | `normalize-url` output | Exact (Redis set `:s`) | Sorted query; keeps hash and trailing slash | Redis |
| StormCrawler | Doc id = hash of URL | Exact (OpenSearch `create`) + local LRU | URL filters and normalisers (`RegexURLNormalizer`, length, path repetition) [read-docs] | Status index |
| Heritrix | URI | Exact (BDB) | URI canonicalisation in the UURI class | Berkeley DB |
| BUbiNG | 128-bit fingerprint in LRU, then Mercator sieve (64-bit hashes sorted on disk) | Exact. "Bloom filter ... only in the parsing stage" for content digests | | Disk [paper] |
| Chan 2025 crawl | URL | Bloom filter; false positives accepted | | Redis |

Facts about Bloom filters:
- BUbiNG says a Bloom filter for URLs loses pages once discovered URLs exceed the sized count [paper, from search snippet].
- Spider's Bloom filter is only a fast "definitely new" path. The set decides [read-source].
- Chan accepted false positives because he treated the crawl as a sample [blog].

### 5.2 Politeness

| System | Unit of politeness | Default delay | Adaptive | Crawl-delay |
|---|---|---|---|---|
| Scrapy | Download slot (host by default) | 0 s, 8 per domain | AutoThrottle (opt-in) | Not applied (#892) |
| Colly | `LimitRule` by domain regex or glob; you must add one | none | No | Not read |
| Katana | Global, per host, per minute | 150 req/s global | No; honours `Retry-After` (cap 30 s) | No |
| Spider | Per domain EMA throttle (feature) | none | Yes (EMA, `adaptive_concurrency`) | Yes, cap 60 s |
| Browsertrix | Global `--delay` after each page | 0 | Rate-limit detection by status and regex | No |
| StormCrawler | Queue per host, domain or IP | 1.0 s, 1 thread per queue | Fetch-error back-off through the status index | Yes, max 30 s |
| Heritrix | Queue per host (SURT) | 5.0 x last fetch time, min 3 s, max 30 s | Yes, delay factor | Yes, up to 300 s |
| Common Crawl (CCBot) | Per host | "a few seconds" | Yes, "adaptive back-off" | Yes |
| BUbiNG | Per host and per IP | Both set separately | | |

Scrapy AutoThrottle algorithm [read-source `extensions/throttle.py`, read-docs `autothrottle.html`]:
1. Start delay 5 s.
2. `target = latency / TARGET_CONCURRENCY` (default 1.0).
3. `new = (old + target)/2`; then `new = max(target, new)`.
4. Clamp between `DOWNLOAD_DELAY` and `AUTOTHROTTLE_MAX_DELAY` (60 s).
5. A non-200 response may not lower the delay.
`latency` is the time to the response headers.

Scrapy docs state the reason: error pages return fast, so a fixed small delay speeds up when the server fails [read-docs].

### 5.3 robots.txt and RFC 9309

RFC 9309 rules (https://www.rfc-editor.org/rfc/rfc9309.html) [read-docs]:
- Match the product token case-insensitively. Merge all matching groups (2.2.1).
- Longest (most octets) matching rule wins (2.2.2).
- Follow at least 5 redirects, even across authorities (2.3.1.2).
- 4xx = "unavailable": crawler MAY access anything (2.3.1.3).
- 5xx or network error = "unreachable": crawler MUST assume complete disallow (2.3.1.4). After about 30 days it MAY treat it as unavailable.
- Cache MAY be used, SHOULD NOT exceed 24 h unless the file is unreachable (2.4).
- Parse limit MUST be at least 500 KiB (2.5).
- `Crawl-delay` and `Sitemap` are NOT in the RFC (grep: no "Crawl-delay" in the text).

Google (https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt) [read-docs]: 4xx except 429 = no file. 5xx and 429: stop crawling for 12 h, then use the last good copy for up to 30 days. Cache up to 24 h. 500 KiB limit. `crawl-delay` "not supported". `Sitemap` is supported and is not tied to a user agent.

| System | On by default | 4xx | 5xx | Cache | Size cap | Crawl-delay |
|---|---|---|---|---|---|---|
| Scrapy (Protego) | No | Parsed as body; usually empty so allow | Body parsed whatever the status, so usually allow. Not RFC [read-source `downloadermiddlewares/robotstxt.py`] | Dict per `(scheme, netloc)`, never expires | None found in Protego | Parser has it; not used |
| Colly (temoto) | No | Allow | Disallow all | Dict per host, forever, no LRU (#608) | None (`ReadAll`) | No |
| Katana | n/a (reads it as a URL source) | | | | | |
| Spider | No | See source | See source | 10k entries, 16 MiB, 512 KiB each | 512 KiB | Yes (cap 60 s) |
| Browsertrix | No (`--useRobots`) | Allow | Allow (empty rules) | LRU 100 in Redis | 100,000 bytes | No |
| StormCrawler (crawler-commons) | Via `RobotsFilter` and fetcher | Allow (403 configurable) | Forbid all, not cached; 429 same | Caffeine cache + error cache | Configurable `http.robots.content.limit` | Yes |
| Heritrix | Yes (policy "obey") | | | Valid 86,400 s | 500*1024 | Yes |
| crawler-commons | | 4xx allow; others "allow none" and defer visits | | | caller | |

Scrapy's cache key on master is the origin `(scheme, netloc)` [read-source]. Earlier code shared rules between HTTP and HTTPS (#8419, closed 2026-10-28; the release that holds the fix is [unverified]) [issue].
Scrapy 4xx and 5xx rows are my reading of the code: `_parse_robots` never reads `response.status` except for stats [read-source, inferred]. I did not run it.

### 5.4 Sitemaps

- Scrapy: `SitemapSpider` follows nested sitemaps and reads `Sitemap:` lines from robots.txt [read-source `spiders/sitemap.py`].
- Colly: none in core.
- Katana: `-kf sitemapxml`. #2130 shows repeated fetches of nested sitemaps and no size cap on plain XML (closed 2026-12) [issue].
- Spider: `sitemap` feature. Budget for sitemap URLs is opt-in (`SPIDER_SITEMAP_RESPECT_BUDGET`), default is unbounded traversal [read-source `website.rs:1202-1208`].
- Browsertrix: `--sitemap`; checks robots.txt, then `sitemap.xml`; supports `lastmod` filter [read-source `util/sitemapper.ts`].
- StormCrawler: `SiteMapParserBolt`. Heritrix: `ExtractorRobotsTxt` extracts sitemap URLs [read-docs].

### 5.5 Retries, sessions, proxies

| System | Retries | Backoff | Proxy / session |
|---|---|---|---|
| Scrapy | `RETRY_TIMES=2`; codes 408, 429, 500, 502, 503, 504, 522, 524; priority -1 per retry [read-source `default_settings.py:592-616`] | None between tries | `HttpProxyMiddleware` only; rotation is third party; cookie jars via `meta["cookiejar"]` |
| Colly | Manual `Request.Retry()` | None | `proxy.RoundRobinProxySwitcher` [read-source `proxy/proxy.go`] |
| Katana | `-retry 1` | `Retry-After` up to 30 s | One `-proxy` (http or socks5) |
| Spider | `RetryStrategy` trait | Exponential, full jitter | `ProxyStrategy` routes by "kind" list; cloud proxies in cloud mode |
| Browsertrix | 2 page retries; 4 for rate-limited pages | Status and `Retry-After` driven; crawl exit code 18 for a supervisor | One proxy for the whole crawl; no HTTP proxy auth |
| StormCrawler | Status index decides (3 errors, then ERROR) | Fetch interval on error 120 min | Proxy manager in protocol layer [unverified, not opened] |
| Heritrix | 30 retries, 900 s apart | Error penalty cost on the queue | n/a |

### 5.6 How large crawlers shape the frontier

Common shape: one queue per host (or domain, or IP), plus a time-ordered structure of "next allowed fetch" per queue.
- Heritrix: BDB work queues per authority, with snooze and budget [read-source].
- BUbiNG: per-host FIFO "visit state", grouped by IP into "workbench entries"; "a priority queue of priority queues of FIFO queues" [paper].
- StormCrawler: the frontier store holds URLs; the spout asks for buckets by host; the fetcher keeps in-memory queues per host with a delay [read-source].
- URL Frontier: queue key chosen by the client; `GetURLs` returns a limited number per queue and a lease [read-docs].
- Browsertrix: one global sorted set, no host queues (politeness is global `--delay` and rate-limit detection) [read-source].
- Chan 2025: per-domain frontier lists in Redis plus a ready queue of domains ordered by next allowed time [blog].
- Postgres frontiers: hobby projects use `next_fetch_at` plus `FOR UPDATE SKIP LOCKED` [blog, search]. `SKIP LOCKED` stops two workers taking one row. It does not stop two URLs from one host being fetched close together; host state needs its own table or queue (same blog sources, e.g. https://medium.com/engineering-playbook/web-crawler-system-design-distributed-crawling-url-frontier-robots-txt-kafka-026bd16b9e76). hmza-hb/crawler is one example [read-docs].
- Known failure modes seen in the sources:
  - Hot hosts. Chan: frontiers of "tens of gigabytes" for yahoo.com and wikipedia.org; he excluded them. Thin sharding of seeds made hot shards [blog].
  - Crash loses state when the queue is memory only (Scrapy #7978) or pop has no lease (scrapy-redis).
  - Queue overflow drops silently (Colly `ErrQueueFull` at 100,000).

---

## 6. Gaps / not found

- Browsertrix pricing (hosted service) and any throughput or memory benchmark: not found.
- Katana throughput and memory: no number from any source.
- Colly Redis, SQLite and Mongo storage repos: not opened. Their quality is unknown.
- StormCrawler proxy and session handling: not read. `stormcrawlerfight` repo and its numbers: not opened (second-hand only).
- StormCrawler Kafka: no module found in the repo (2026-12-28). Kafka only appears in scrapy-cluster.
- Spider `robots_cache.rs` behaviour on non-2xx: not traced. Spider's current full benchmark page (https://spider.cloud/benchmarks/) not read.
- Scrapy: no independent memory-per-URL measurement for the seen set (my 80 to 100 bytes is an estimate). No independent test of scrapy-playwright throughput.
- Independent (no-stake) benchmark that compares Scrapy, Colly, Katana, Spider, StormCrawler and Browsertrix on the same workload: none found. The netweir table is the best open one, and it is ADJACENT.
- The "turbo-surf" harness README and the HasData, GcrawlAI and fastCRW blog numbers: seen only through search summaries. Not verified.
- Employer of Scrapy maintainers; Nutch internals (CrawlDb format, generate scoring); Common Crawl main-crawl frontier internals: not found.
- Browsertrix `restartsOnError` docs (#787) and per-browser memory limits: no numbers.
- No HN or Reddit thread about Spider, Colly or Katana maintenance was found by search. Only GitHub issues.
- Bloom filter false-positive rates in practice for crawlers: only Chan's design note; no measured loss figure.


---

# Part A2. AI-era crawlers, platforms and agents


Date of research: 2026-12-28. Research only. No code was run or built.
Tags: [read-source] [read-docs] [issue] [blog] [paper] [unverified].
Benchmarks are flagged VENDOR (run by the seller or a direct competitor) or INDEPENDENT (no sale interest).
Sources were cloned or fetched into `scratchpad/repos8/a2/` (shallow clones) and `scratchpad/repos8/a2-docs/` (curl). Clone commits: crawl4ai `ae5bf84`, firecrawl `dc89231`, stagehand `5ef2e6f`, browser-use `fb2d8d0`, crawlee `1e2b823`, skyvern `eaffd6d`.
GitHub numbers come from `gh api` on 2026-12-28 [read-source].

## 0. Headline findings

1. Crawl4AI is a library first. Its "job queue" is an in-process `asyncio.Queue`. Redis only holds task results (1 h TTL). A restart loses queued jobs. [read-source: `deploy/docker/work_queue.py`, `api.py`, `config.yml`]
2. Firecrawl left BullMQ for its own Postgres queue, NuQ (`FOR UPDATE SKIP LOCKED`, `pg_cron` lock reaper). BullMQ now only runs a "precrawl" queue. Redis is kept for crawl state. An optional FoundationDB backend exists. [read-source: `apps/nuq-postgres/nuq.sql`, `nuq.ts`, `queue-service.ts`, `docker-compose.yaml`]
3. Firecrawl publishes its own scrape benchmark. The repo `firecrawl/scrape-evals` now returns HTTP 404, so that harness is not public. Firecrawl's benchmark page lists the Jan 2026 run under "Also published", with a dataset link and no harness link. [read-docs: https://www.firecrawl.dev/benchmarks.md ; `curl` of the repo URL returned 404 on 2026-12-28]
4. The Scrapeway benchmark ranks Firecrawl 82% vs Scrapfly 97% (Nov 2026). Scrapeway does not state its owner. Scrapfly (the winner) promotes it heavily. [read-docs: https://scrapeway.com/ ; https://scrapeway.com/methodology]
5. Crawlee v4 went GA on 2026-12-03. v4.0.1 followed on 12-14 and v4.0.2 on 12-18. No v4.0.3 exists yet. [read-docs: https://github.com/apify/crawlee/releases]
6. The lock-loss bug (#2849, open) was fixed in PR #4610 on 2026-12-21. The PR targets branch `3.x`, not v4. The issue stays open. [issue: https://github.com/apify/crawlee/pull/4610]
7. New v4 memory bug after 12-18: #4646. `HttpCrawler` with the default `impit` client retains every page on Node 22 (about 1.14 MB per request). [issue: https://github.com/apify/crawlee/issues/4646]
8. browser-use 1.0 (2026-11-10) replaced its engine. The agent now writes Python in a REPL over raw CDP. The default browser and default model are now the vendor cloud. [read-source: `MIGRATING.md`, `README.md`]
9. Browser-agent benchmarks are almost all self-reported. Browser Use says its own stealth sample is "not fair" by design. [read-docs: https://browser-use.com/benchmarks/browsers]
10. Cloudflare now sells a `/crawl` job API with a full state model. It is the best public template for a queue-product API. [read-docs: https://developers.cloudflare.com/browser-rendering/rest-api/crawl-endpoint/]

## 1. Comparison table

| Item | Crawl4AI | Firecrawl | Apify platform | Crawlee 4 | Stagehand | browser-use | Skyvern |
|---|---|---|---|---|---|---|---|
| Kind | Python lib + Docker API + cloud | API product + self-host stack | Managed Actor platform | JS/TS lib (+Python port) | TS/Py/Go SDK for browser agents | Python agent lib + cloud | Python agent + UI + cloud |
| Licence | Apache-2.0 [read-source: LICENSE] | AGPL-3.0 core [read-source: LICENSE]; SDKs MIT [unverified] | Platform closed; OSS parts listed in 3.3 | Apache-2.0 [gh api] | MIT [read-source] | MIT [read-source: pyproject] | AGPL-3.0, except cloud anti-bot [read-source: README] |
| Stars (2026-12-28) | 89,520 | 224,760 | n/a | 26,864 | 26,432 | 124,544 | 23,774 |
| Latest release | v0.9.7 (2026-12-24) | v2.11.989 tag; last GitHub "release" v2.11.0 (2026-06-19) | n/a | v4.0.2 (2026-12-18) | `@browserbasehq/stagehand@4.5.0` (2026-12-16) | 1.0.12 (2026-12-08) | v1.0.59 (2026-12-19) |
| Queue / state | in-proc asyncio queue; Redis for results | Postgres NuQ (+RabbitMQ, Redis) | Apify API; DynamoDB/S3 behind it | Pluggable backend; FS (Rust) default | none (agent loop) | none (agent loop) | Postgres + in-proc background tasks |
| Process model | one asyncio process, shared Chromium pool | API + workers + Playwright microservice | one container per run | one Node process per crawler | in the browser (extension, v4) | one Python process + CDP | FastAPI + Playwright |
| Bus factor (top committer share) | unclecode 1,074 + ntohidi 532 | nickscamara 1,914 + mogery 1,912 | company | mnmkng, B4nan, jancurn (company team) | seanmcguire12 651 | MagMueller 3,814 | wintonzheng 2,691 |
| Sources | [gh api] | [gh api] | | [gh api] | [gh api] | [gh api] | [gh api] |

All star, release and contributor numbers: [read-source via `gh api`, 2026-12-28].

## 2. Crawl4AI (unclecode)

### 2.1 Design
- Core is an async Python crawler on Playwright (and patchright, per the 0.9.6 dependency floors). One process. [read-source: `CHANGELOG.md` 0.9.6; `crawl4ai/async_webcrawler.py`]
- `MemoryAdaptiveDispatcher` defaults: pressure at 90% memory, critical 95%, recovery 85%, poll every 1 s, `max_session_permit` 20, fairness timeout 600 s. Tasks wait in an `asyncio.PriorityQueue`. After 600 s of continuous pressure it raises `MemoryError`. [read-source: `crawl4ai/async_dispatcher.py` lines 148-208]
- It throttles. It does not kill a hungry browser. Memory is system-wide (`psutil`), not per process. [read-source: `crawl4ai/utils.py` `get_true_memory_usage_percent`]
- Docker server (FastAPI). Browser pool has three tiers: PERMANENT, HOT_POOL, COLD_POOL. A config seen 3+ times is promoted. A global semaphore caps 40 pages. Browser context recycles after 200 pages. Idle TTL 300 s. [read-source: `deploy/docker/crawler_pool.py`, `config.yml`]
- Default Chromium args include `--no-sandbox`. The config comment says this lets a renderer exploit reach the container. [read-source: `deploy/docker/config.yml`]
- Job queue: `WorkQueue` = fixed 4 workers draining an `asyncio.Queue` (max 1000, 503 when full). Optional per-caller cap. Not persistent. [read-source: `work_queue.py`, `config.yml`]
- Status of a job in Redis: `processing`, `completed`, `failed` only. A job is "processing" the moment it is created. There is no "queued" state. [read-source: `deploy/docker/utils.py` `TaskStatus`; `api.py` `handle_crawl_job`]
- Webhook: 5 attempts, exponential backoff. SSRF checks on the URL. [read-source: `webhook.py`]
- `deploy/docker/ARCHITECTURE.md` is stale (it says version 0.7.4, Oct 2025). Trust the code, not that file. [read-source]

### 2.2 Strengths
- Apache-2.0. Biggest star count of the group. [gh api]
- Cheap local use. A library call, no server needed.
- Active security work: 0.9.0 "secure by default" Docker server, then 0.9.6 and 0.9.7 each closed 6 to 11 advisories. [read-source: CHANGELOG]

### 2.3 Weaknesses and sharp edges
- Docker server was open and trusted callers before 0.9.0. 0.8.7 (2026-06-01) fixed pre-auth RCE via an AST "sandbox" escape (CVSS 9.8), a hook sandbox escape (9.8), a hardcoded JWT secret `"mysecret"` (9.8) and SSRF. A Python "sandbox" in-process failed twice. [read-source: CHANGELOG 0.8.7]
- 0.9.6: the pool shared one browser context between API callers, so cookies leaked across callers. 0.9.7: the result cache was keyed by URL only. [read-source: CHANGELOG]
- Open resource-leak issues in 2026: #2202 (pages and renderer processes pile up for weeks on `/crawl`), #2205 (no timeout on post-navigation ops; pages leak on cancel), #2083 (`arun_many` stream close does not await dispatcher cleanup), #2597 (monitor divides MB by bytes). Older: #1256 (memory leak on repeated `/md`), #943 (Chrome processes remain). [issue: https://github.com/unclecode/crawl4ai/issues/2202 etc.]
- Two fixes landed late: #2231 (pooled browsers get ~5 s slower per navigation; fixed with recycle) and #2657 (last page of a crawl never closed; fixed in 0.9.7). [issue]
- Bus factor: two people hold about 1,600 of the visible commits. [gh api]

### 2.4 Benchmarks
| Claim | Who ran it | Flag | Notes |
|---|---|---|---|
| "10x memory efficiency" (500-700 MB to 50-70 MB per concurrent user) | Crawl4AI docs | VENDOR | Only in stale ARCHITECTURE.md. No independent run found. [read-source] |
| Prefetch mode 5-10x faster URL discovery | Crawl4AI docs | VENDOR | [read-source: `docs/md_v2/core/deep-crawling.md` line 869] |
| 90.4% success, 12 pages/s (vs Firecrawl 95.7%, 16 p/s) on 1,000 URLs, Feb 2026 | Spider (competitor) | VENDOR | Crawl4AI self-hosted, default settings, no proxy. [blog: https://spider.cloud/blog/firecrawl-vs-crawl4ai-vs-spider-honest-benchmark/] |
| 58.0% coverage, 0.45 F1 | Firecrawl scrape-evals README (via search snippet) | VENDOR | Repo is now 404. [unverified] |
| Median latency 1.4 s, lowest of 7 (Crawl4AI Cloud), Oct 2026 | WebCrawlerAPI (competitor) | VENDOR | 806 URLs. [blog: https://webcrawlerapi.com/benchmarks/scrape-quality] |
| F1 0.790 (`fit_markdown`), 131 ms median per page, on 181 ScrapingHub article pages | One individual's local run, 2026-10-14 | INDEPENDENT (single person, no sale interest) | Firecrawl self-host got 0.785 and 2,155 ms. Pages are article-only. [blog: https://robertz.co/knowledge/computer-science/ai-llm-engineering/web-scraper-extraction-quality/] |

"Beats X" claims: Crawl4AI itself makes few direct claims. The "10x memory" claim has vendor-only evidence. Competitor benchmarks that rank it below Firecrawl are also vendor-run.

### 2.5 Licence and pricing
- Library and Docker server: Apache-2.0, free. [read-source]
- Cloud: 1,000 free credits per month, plans from $10, pay as you go. [read-source: README lines 108, 147]
- The README now leads with the cloud ("funds the library"). The `crwl cloud` CLI and a cloud notice ship in the library. [read-source: README line 529; `crawl4ai/cloud_notice.py`]

### 2.6 Cadence
v0.8.0 2026-01-12, v0.8.7 06-01, v0.9.0 06-18, 0.9.2 07-15, 0.9.3 08-31, 0.9.4 09-23, 0.9.5 10-14, 0.9.6 11-20, 0.9.7 12-24. About one release every 3 to 5 weeks. [read-source: CHANGELOG; gh api]

## 3. Firecrawl

### 3.1 Self-host architecture
- Compose services: `api` (API + workers via `harness.js`), `playwright-service`, `redis`, `rabbitmq`, `nuq-postgres`, and FoundationDB for the optional backend. Only port 3002 is published. [read-source: `docker-compose.yaml`; `SELF_HOST.md`]
- Queue = NuQ on Postgres. Table `nuq.queue_scrape` with states `queued|active|completed|failed`, `priority int`, `lock uuid`, `stalls`, `group_id`, `owner_id`. Claim uses `ORDER BY priority, created_at FOR UPDATE SKIP LOCKED`. [read-source: `nuq.sql` lines 40-65; `nuq.ts` lines 1522, 1639]
- A `pg_cron` job every 15 s requeues jobs locked more than 1 minute. After 9 stalls the job is failed. Another cron deletes completed non-group jobs after 1 h and failed after 6 h. [read-source: `nuq.sql` lines 133-136]
- A separate backlog table holds jobs over the team concurrency limit (`times_out_at`). [read-source: `nuq.sql`]
- RabbitMQ carries "listen" messages for jobs. Postgres `pg_notify` also exists. [read-source: `nuq.ts` imports `amqplib`; `nuq.sql`]
- Redis keeps per-crawl state: `crawl:<id>:visited`, `visited_unique`, 24 h expiry. Dedupe uses `SADD` with rollback on failure. [read-source: `lib/crawl-redis.ts` lines 640-930]
- BullMQ is still a dependency, but only `precrawlQueue` remains in `queue-service.ts`. Admin queue UI uses `BULL_AUTH_KEY`. [read-source]
- `nuq.sql` comments mention an "18M-row" production table and tuned checkpoint/autovacuum settings. [read-source]
- Playwright microservice: one `chromium.launch`, a new browser context per request, a semaphore (`MAX_CONCURRENT_PAGES`, default 10), SSRF checks. No browser pool. [read-source: `apps/playwright-service-ts/api.ts` lines 25-246]
- Compose defaults: `NUM_WORKERS_PER_QUEUE` 8, `MAX_CONCURRENT_JOBS` 5, `BROWSER_POOL_SIZE` 5; API 4 CPU / 8 GB, Playwright 2 CPU / 4 GB. [read-source: `docker-compose.yaml`]

### 3.2 What self-host lacks
- Fire-engine (the closed scraping and anti-bot engine). Docs: "it is not included". The OSS tree only references engine names such as `fire-engine;tlsclient;stealth`. [read-docs: https://docs.firecrawl.dev/contributing/self-host ; read-source: `engines/index.ts` lines 309-310]
- Screenshots and page actions: "not available in the default stack". Agent, Browser, interact: use the cloud. [read-docs: same page]
- Alexandria data providers: cloud only. [read-docs: same page]
- No auth by default (`USE_DB_AUTHENTICATION=false`). No persistent volumes for Postgres, Redis, RabbitMQ in the compose file. [read-source: `SELF_HOST.md`]

### 3.3 Sharp edges (issues)
- #5977 open: idle NuQ workers poll with `basic.get`, so the RabbitMQ WAL grows with zero messages. [issue]
- #5415 open: batch-scrape backlog jobs stranded when a nuq-worker dies mid-promotion; reconciler cannot recover non-UUID team ids. [issue]
- #3662: nuq workers leak Redis connections until `maxclients`. [issue: https://github.com/firecrawl/firecrawl/issues/3662]
- #6250 open: local serve stops answering `/health` under steady scrape load (blocking pool tied in `getaddrinfo`). [issue]
- #6584 open: first boot of v2.11.162 exits with Postgres error 28P01 until `nuq-postgres` is recreated. [issue]
- #5897 open: scrape of a blocked private target returns `success: true`. #4902 open: SSRF in webhook handoffs. [issue]
- #6410 open: webhook sender leaves response bodies unconsumed and leaks connections. [issue]
- Many open "[BOUNTY]" doc-translation issues dominate the newest list. This is noise, not product signal. [issue]

### 3.4 Benchmarks
| Claim | Who ran it | Flag | Notes |
|---|---|---|---|
| 96% coverage, 0.638 F1, p95 3,387 ms, 1,000 URLs, run 2026-01-13 | Firecrawl | VENDOR | Dataset `firecrawl/scrape-content-dataset-v1` is public. Harness not published. Coverage means "at least 10% of expected text". [read-docs: https://www.firecrawl.dev/benchmarks.md] |
| 80.9% coverage / 0.68 F1 vs Exa 76.3, Tavily 67.6, Crawl4AI 58.0 | Firecrawl `scrape-evals` README | VENDOR | Repo gone (404). Numbers differ from the 96% run. [unverified: search snippet] |
| 95.7% success, 88.4% on protected pages, 16 pages/s | Spider (competitor) | VENDOR | Feb 2026, 1,000 URLs. [blog: Spider URL above] |
| 89.7% success, third of 7 | WebCrawlerAPI (competitor) | VENDOR | Oct 2026, 806 URLs, `maxAge=0`. [blog: WebCrawlerAPI URL above] |
| 82% success, 5.7 s mean, $2.01 per 1,000 successes (Nov 2026); reddit.com and facebook.com 0% | Scrapeway | INDEPENDENT? (owner not stated; see 3.5) | 15 targets, up to 1,500 requests each. Default configs. [read-docs: https://scrapeway.com/web-scraping-api/firecrawl] |
| Self-host F1 0.785, 2,155 ms median | Individual local run | INDEPENDENT | Article pages only. [blog: robertz.co URL above] |
| Firecrawl 62% in a "fetch quality" test | TinyFish | VENDOR (TinyFish sells a fetch API) | [unverified: search snippet] |

### 3.5 About Scrapeway
- Scrapeway says "No affiliate links. No sponsors." and "We pay for every plan ourselves." It lists 6 providers: Firecrawl, ScraperAPI, Scrapfly, Scrapingdog, WebScrapingAPI, ZenRows. [read-docs: https://scrapeway.com/methodology]
- It does not test Crawl4AI, Zyte or Bright Data. [read-docs: same page]
- It does not name its owner. I found no source that confirms Scrapfly owns it. Scrapfly cites it on its comparison pages. [read-docs: https://scrapfly.io/compare] [unverified owner]
- The target URL list is private. Success means "expected content found", checked per page type. [read-docs]
- Treat it as "undisclosed-owner". Use it only as one data point.

### 3.6 Independent evidence for "beats X" claims
| Firecrawl claim | Independent evidence? |
|---|---|
| Beats Exa, Tavily, Crawl4AI on coverage/quality | No. Only its own run. |
| Best on anti-bot pages | Partly. Scrapeway shows 93% Amazon, 77% Twitter, 67% Google, 0% Reddit/Facebook on the cloud API. That is the cloud engine, not self-host. |
| Self-host equals cloud | Contradicted by its own docs (no Fire-engine, no actions, no screenshots). |

### 3.7 Pricing and licence
- Core: AGPL-3.0. A hosted service that modifies it must publish source. [read-source: LICENSE]
- Credits: 1 per page (scrape or crawl), 1 per map call, 2 per 10 search results, +4 per page for JSON/Question/Highlight formats. [read-docs: https://www.firecrawl.dev/pricing]
- Plans (annual billing): Free 1,000 credits (2 concurrent); Hobby $16 for 15k (5); Standard $83 for 100k (25); Growth $333 for 500k (50); Scale $599 for 1M (100). [read-docs: https://www.firecrawl.dev/pricing]
- Crawl `limit` defaults to 10,000 pages. The API returns 402 if credits cannot cover the limit. [read-docs: https://docs.firecrawl.dev/features/crawl]
- Queue caps: 50,000 queued jobs on Free/Hobby/Standard, 100,000 Growth, 200,000+ Scale. Queue wait counts against `timeout`. [read-docs: https://docs.firecrawl.dev/rate-limits]

### 3.8 Maturity and cadence
- GitHub "releases": v2.6.0 2025-11-14, v2.7.0 12-05, v2.8.0 2026-02-03, v2.9.0 04-10, v2.10 05-15, v2.11.0 06-19. [gh api]
- Git tags run to v2.11.989 (one tag per merge). So release dates alone hide the real pace. [read-source: `gh api tags`]
- Bus factor: two founders each with about 1,900 commits; a bot has 235. [gh api]

## 4. Apify platform

### 4.1 Design
- Control plane (Console, API) and execution plane (runs). Each run executes "in its own isolated environment" with its own filesystem, memory and CPU. The environment is destroyed after the run. [read-docs: https://docs.apify.com/security/architecture]
- The docs do not name the isolation technology (container, microVM). [read-docs: same page] [unverified detail]
- Platform runs on AWS, one region, multiple zones. MongoDB Atlas for the main database. DynamoDB and S3 hold request queues, datasets and key-value stores. [read-docs: same page]
- Run states: `READY`, `RUNNING`, `SUCCEEDED`, `FAILED`, `TIMING-OUT`, `TIMED-OUT`, `ABORTING`, `ABORTED`. A terminal run can be "resurrected" to `RUNNING` with the same storage. A graceful abort gives 30 s. [read-docs: https://docs.apify.com/platform/actors/running/runs-and-builds]
- Request queue (server side): REST under `/v2/request-queues/{id}`; `clientKey` (1-32 chars) detects multiple clients; locking is `listAndLockHead`, `prolongRequestLock`. Named queues are kept indefinitely; unnamed are deleted when the plan retention ends. [read-docs: https://docs.apify.com/platform/storage/request-queue]
- API limits: 250,000 requests/min global, 60 req/s per resource. [read-docs: https://docs.apify.com/api/v2]

### 4.2 Limits and pricing
| Item | Free | Starter | Scale | Business |
|---|---|---|---|---|
| Monthly fee | $0 ($5 usage) | $19 | $199 | $999 |
| Compute unit (1 GB RAM-hour) | $0.20 | $0.20 | $0.16 | $0.13 |
| Max Actor RAM | 16 GB | 64 GB | 256 GB | 512 GB |
| Max concurrent runs | 5 | 32 | 128 | 256 |
| Residential proxy | $8/GB | $8/GB | $7.5/GB | $7/GB |

[read-docs: https://apify.com/pricing ; https://docs.apify.com/platform/limits]
- CPU = memory / 4 GB per core. 4,096 MB gives 1 core. Disk = 2x memory. [read-docs: usage-and-resources page]
- Node actors rarely use more than 1 core. Above 4 GB RAM a Cheerio crawler gains nothing. [read-docs: same page]
- Pay-per-event Actors exist (example "$2.30 per 1,000 results"). Store developers set prices. [read-docs: https://apify.com/pricing]
- Webhook retries: about 1 min, 2, 4, up to the 11th retry after about 32 h. [read-docs: https://docs.apify.com/platform/integrations/webhooks/actions]
- Run lifecycle, queue, storage and scale limits come as one bundle. Concurrency is capped per plan (5 on Free).

### 4.3 Open versus lock-in
- Open: Crawlee, Fingerprint Suite, impit, proxy-chain, CLI, MCP server, Actor whitepaper, API clients, SDKs. [read-docs: footer of https://docs.apify.com/platform/limits]
- Closed: the platform itself (orchestrator, storage service, proxy pool, Store). [unverified: no source repo found]
- Lock-in vectors: server-side queue locking, `MIGRATING`/`ABORTING` events, Apify Proxy, Store Actors, and pay-per-event pricing. Crawlee v4 moved platform consistency logic out to the Apify SDK. [issue: https://github.com/apify/crawlee/issues/3328]
- Cheaper compute is not the pitch. $0.20 per CU = $0.20 per GB-hour. Compare with a normal VM.

### 4.4 Benchmarks
- I found no benchmark of Apify throughput, queue latency or run start time. Apify claims its orchestrator is "tuned to minimize startup latency". [read-docs: architecture page] No number given. [unverified]

## 5. Crawlee 4 (verification and delta)

Already covered in file 04. This section verifies and extends.

### 5.1 GA date (verified)
- v4.0.0-rc.0 2026-08-13, rc.1 10-06, rc.2 and rc.3 11-25, **v4.0.0 2026-12-03**, v4.0.1 12-14, v4.0.2 12-18. [read-docs: `gh api releases`]
- The maintainer blog post "Crawlee v4: Untangled" is dated 2026-12-03. It says v4 is the first major since July 2022. [blog: https://crawlee.dev/blog/crawlee-v4]
- No v4.0.3 or later exists on 2026-12-28. Latest master commit: 2026-12-28 (pnpm bump). [read-source]
- 3.x line is still alive: v3.18.4 on 2026-12-18. [gh api]

### 5.2 What changed vs v3 (from the upgrade guide and blog)
| Area | v3 | v4 | Source |
|---|---|---|---|
| Autoscaling | `AutoscaledPool`, `Snapshotter`, `SystemStatus` | `ConcurrencySystem`, shareable across crawlers; custom `LoadSignal` | [read-docs: `docs/upgrading/upgrading-v4/autoscaling.md`] |
| Storage backend | 7 classes | 4 classes; `FileSystemStorageBackend` (Rust core) or `MemoryStorageBackend` | [read-docs: `storage-backends.md`] |
| Queue | `RequestQueueV1` + `V2` | one `RequestQueue`; backend is the source of truth | [read-docs] |
| Handler writes | direct | transactional (deferred, committed on success) | [read-docs: `upgrading-v4.md` line 982] |
| HTTP client | got-scraping (mandatory) | `impit` default; got-scraping opt-in; native `Response` | [read-docs: lines 796-821] |
| Browsers | `browserPoolOptions` | removed; `remoteBrowser` option; `IBrowserPool` interface | [read-docs: lines 658; `browser-management.md`] |
| Sessions | proxy tiers, rotation counters | session = proxy + cookies + fingerprint, rotated whole | [read-docs: `sessions-and-proxies.md`] |
| Timeouts | summed | navigation and handler timed separately; per-route timeouts | [read-docs: lines 491-509] |
| Pacing | `sameDomainDelaySecs` simple | `ThrottlingRequestManager` (per-domain backoff, robots Crawl-delay) | [read-docs: line 1245] |
| Multi-crawler | shared default queue | separate default queues; repeated `run()` keeps queue | [read-docs: lines 825-879] |
| Platform | Node 16+ | ESM only, Node 22.15+, TypeScript 5.9+, Zod 4, Cheerio 1 | [read-docs: lines 97-181] |
| Tooling | none | `@crawlee/upgrade` prints an AI migration prompt | [read-docs: line 18] |
| Cookie/TLS | `ignoreSslErrors` false | `ignoreTlsErrors` defaults to false | [read-docs: line 694] |

### 5.3 Issues after 2026-12-18 (checked 2026-12-28)
- #4646 open: Node 22 `HttpCrawler` + default impit retains each page body and DOM through `AbortSignal.any()`. Heap 153 MB at 40 requests, 335 MB at 200. Crash after about 1,800 requests (~45 min) at 2 GB. Same code on 3.18.2 and on Node 26 is flat. [issue: https://github.com/apify/crawlee/issues/4646]
- #4662 open: one Ctrl+C under `npm start` kills the crawler instead of pausing. State is not persisted. [issue]
- #4654 open: a session default fingerprint overrides `fingerprintGeneratorOptions`. [issue]
- #4671 open: social-handle regex matches lookalike domains. [issue]
- Merged on master after 12-18: #4639 (no task start after `pause()`/`abort()` during readiness check), #4637 (unify StagehandCrawler remote options). Not yet in a release. [gh api]
- Merged on `3.x` only: #4610 (prevent lost and overlapping RequestQueue locks; root causes: buffered head locks never prolonged, memory client ignored `clientKey` ownership, implicit queues kept 180 s lock). #2849 still open. [issue: https://github.com/apify/crawlee/pull/4610]
- So the v4 status of the #2849 lock-loss class is unknown. The v4 queue was rewritten, so the fix may not apply. [unverified]

### 5.4 Benchmarks
- No first-party or independent v4 benchmark found. v4 guide makes qualitative claims only ("Timeouts that mean what they say"). [read-docs] No "beats X" numbers.

## 6. Stagehand (Browserbase)

- MIT. Monorepo packages: `sdk-ts`, `sdk-python`, `extension`, `protocol`, `cli`, `evals`. [read-source: `packages/`]
- v3 (launch post, date not captured): removed Playwright, talks CDP directly, modular driver (Puppeteer or any CDP driver). Claim: "44.11% faster on average" than v2 on iframe and shadow-DOM actions. [blog: https://browserbase.com/blog/stagehand-v3]
- v4 (2026-08-10): core moves into a browser extension that runs next to the page. SDKs in TypeScript, Python and Go call it over RPC. Motivation: a client-side mirror of browser state races on remote browsers ("Target page, context or browser has been closed"). A `window.open` popup could escape `Fetch.enable` domain policy. [blog: https://www.browserbase.com/blog/stagehand-v4]
- Caching (Feb 2026): caches the resolved selector per action, validates the page, then runs without an LLM. Claimed speedup "as high as ~80%" across two runs. The post title says "where it breaks". [blog: https://browserbase.com/blog/stagehand-caching]
- Cost: library is free. LLM tokens extra. Browserbase cloud: Free (3 browsers), Developer $20 (25 browsers, 100 h then $0.12/h), Startup $99 (100 browsers, 500 h then $0.10/h), Scale custom. Proxy $10-12/GB. [read-docs: https://www.browserbase.com/pricing]
- "Beats" claims: v3 "44% faster" is v3 vs v2, vendor-run, no competitor. [blog] No independent run. Online-Mind2Web on the Steel board: Stagehand (Gemini 2.5 CU) 65.0%, Stagehand (Sonnet 4.5) 55.0%, both submitted by Browserbase, 2026-03-25; Browser Use Cloud 97.0% submitted by Browser Use. [read-docs: https://leaderboard.steel.dev/results] Steel sells browsers too. All rows are self-reported (column "Organization"). [read-docs]
- Open issues (Dec 2026): #3767 `fill()` on disabled field edits a different field; #3756 `act()` fails on a clock jump; #3661 extension path missed by serverless file tracers. [issue: https://github.com/browserbase/stagehand/issues]
- Crawlee ships a `StagehandCrawler` (needs Node 22.15+). [read-source: crawlee `packages/stagehand-crawler`]
- Queue relevance: none. It is a per-session agent loop. Concurrency is a Browserbase plan limit.

## 7. browser-use

- MIT, Python >= 3.11. v1.0.0 on 2026-11-10; 1.0.12 on 12-08; 0.13.x until 10-26. [gh api; read-source: pyproject]
- 1.0 replaced the engine: the model writes Python in one persistent REPL, with `browser-harness` helpers and raw CDP, on Pydantic AI. [read-source: `MIGRATING.md` lines 1-9]
- 1.0 defaults: browser = Browser Use Cloud (local Chrome needs `Browser('chromium')`); model = `bu-4.0` on their gateway at $1.80/$9.00 per 1M tokens in/out; one Browser Use key. Localhost tasks fail in a cloud browser. [read-source: `MIGRATING.md` table]
- Cloud price: $0.06 per browser-hour, per minute; proxy $5/GB; 10 concurrent sessions free, 50 after a $100 top-up, 250 after $1,000. [read-docs: https://browser-use.com/pricing.md]
- Telemetry on by default (`ANONYMIZED_TELEMETRY=false` to stop). [read-source: README line 181]
- Stealth infra claims: own Chromium (84% with CAPTCHA solver off, 90.5% on), residential IPs at $5/GB. [read-docs: https://browser-use.com/benchmarks/browsers]
- Benchmark claims and who checks them:
  | Claim | Runner | Flag | Caveat |
  |---|---|---|---|
  | 90.5% of visits got through, next 82% (Anchor), Browserbase 78.5%, 100 sites x 2, 2026-09-25 | Browser Use | VENDOR | Page says: "We picked sites where Browser Use got through before… They are hard on purpose." [read-docs] |
  | "Rerun independently on Sep 25: Browser Use 90%, best other 85%" | unnamed | unverified | Not named on the page. [read-docs] |
  | 97.6% Stealth Bench V2 (2026-12-08) | Browser Use | VENDOR | No method page seen. [read-docs: README line 34] |
  | #1 of 5 on BrowserArena stealth, 91% | BrowserArena | unknown operator | [read-docs: README; not opened] [unverified] |
  | Online-Mind2Web 97.0% (bu-max) | Browser Use, listed on Steel board | VENDOR | Hosted product, not the OSS library. [read-docs: Steel] |
- Benchmark repo `browser-use/benchmark` encrypts the task files "to keep text out of crawlers and training data". So outsiders can run it but cannot read tasks. [read-source: README lines 104, 262]
- Bus factor: MagMueller has 3,814 commits (next 1,810). [gh api]

## 8. Skyvern (table-level, but one design fact)
- AGPL-3.0 core, "with the exception of anti-bot measures available in our managed cloud". [read-source: README line 593]
- OSS stack: FastAPI, Postgres (SQLAlchemy/Alembic), Playwright 1.61, Redis. Runs use FastAPI `BackgroundTasks` and an in-process executor, not a durable queue. [read-source: `pyproject.toml`; `skyvern/forge/sdk/routes/agent_protocol.py`; `skyvern/forge/sdk/executor/`]
- Task states: `created`, `queued`, `running`, `timed_out`, `failed`, `terminated`, `completed`, `canceled`. [read-source: `skyvern/forge/sdk/schemas/tasks.py` line 258]
- Cloud plans from search: Free 5,000 credits, Hobby $29, Pro $149. [blog: https://www.skyvern.com/md/pricing.md] [unverified: snippet only]
- Benchmark: WebVoyager 85.85% (Skyvern 2.0, self-reported, Jan 2025). WebVoyager is called saturated. [read-docs: Steel board]
- Releases: v1.0.54 2026-09-22 to v1.0.59 12-19, about monthly. [gh api]

## 9. Other 2026 entrants (one row each)
| Product | What it is | Key facts | Tag |
|---|---|---|---|
| Cloudflare Browser Run `/crawl` | Async crawl job API | Max job 7 days; results kept 14 days; $0.09 per browser hour after 10 h on Workers Paid; free: 5 jobs/day, 100 pages | [read-docs: https://developers.cloudflare.com/browser-rendering/rest-api/crawl-endpoint/ ; .../pricing/ ; .../limits/] |
| Zyte API | Per-request API with tiered pricing | From $0.06 per 1,000 successes; browser requests about $1 to $16 per 1,000 pay-as-you-go | [unverified: third-party summaries of https://www.zyte.com/pricing] |
| Bright Data Crawl API | Crawl by record | $1.50 per 1,000 records pay-as-you-go; async snapshot ids in Scraper API | [read-docs: https://brightdata.com/pricing/crawl-api] |
| ScrapingBee | Per-credit scrape API | JS render 5 credits; reported acquired by Oxylabs (June 2025 or Jan 2026; sources disagree); no crawl API seen | [unverified] |
| Tavily `/crawl` | Synchronous crawl | `max_depth` 1-5, `max_breadth` default 20, `limit` default 50, `timeout` 10-150 s; no job id | [read-docs: https://docs.tavily.com/documentation/api-reference/endpoint/crawl.md] |
| Exa `/contents` | Page content + subpages | `maxAgeHours` (0 = live, -1 = cache), `subpages`; HTTP 200 can hide per-URL failures | [read-docs: https://exa.ai/docs/reference/crawling-subpages] |
| Jina Reader | URL prefix reader | Free without key at 20 RPM; free key 10M tokens | [unverified: search snippet; https://jina.ai/reader] |
| Olostep | Crawl API | POST `/v1/crawls`; poll or `webhook_url`; `GET /v1/crawls/{id}/pages?cursor&limit`; per-page `retrieve_id` | [read-docs: https://www.olostep.com/crawls-endpoint] |
| Spider (spider.cloud) | Rust crawl API | Runs and publishes its own benchmark (see 11) | [blog] VENDOR |
| fastCRW (`fastcrw/crw`) | Rust Firecrawl-compatible API, AGPL-3.0 | Claims 1.5x faster than Firecrawl, 6 MB RAM; own benchmark | [blog: https://fastcrw.com/blog/firecrawl-vs-crawl4ai-vs-crw] VENDOR |
| WebCrawlerAPI, Context.dev | Markdown APIs | Appear only in vendor-run benchmark | [blog] |
| Anchor, Kernel, Steel, Hyperbrowser, Browserless | Cloud browsers | Competitors in Browser Use's stealth table | [read-docs: browser-use benchmark] |
| Moli (Lexmount) | Rust headless browser with CDP | Crawlee blog guest post 2026-12-15 | [blog: https://crawlee.dev/blog] |

## 10. Crawl API shape (what a queue product must match)

| Product | Start | Poll | Job states | Results paging | Push | Limits |
|---|---|---|---|---|---|---|
| Firecrawl v2 | `POST /v2/crawl` -> job id | `GET /v2/crawl/{id}` | `scraping`, `completed` seen; also `failed`, `cancelled` [unverified: only two shown in docs] | `next` URL when body over 10 MB (`?skip=N`); `GET /crawl/{id}/errors` | webhook events `started`, `page`, `completed`, `failed`; WebSocket | default `limit` 10,000; results kept 24 h; webhook 10 s timeout, 3 retries at 1, 5, 15 min |
| Cloudflare `/crawl` | `POST .../browser-run/crawl` -> `result` = id | `GET .../crawl/{id}?limit=1` | job: `running`, `completed`, `errored`, `cancelled_by_user`, `cancelled_due_to_limits`, `cancelled_due_to_timeout`; URL: `queued`, `completed`, `disallowed`, `skipped`, `errored`, `cancelled` | `cursor` when over 10 MB; `limit`; `status` filter | Queues events `crawl.started`, `.updated`, `.finished` | 7-day max run; 14-day retention; `maxAge` cache (default 86,400 s) |
| Olostep | `POST /v1/crawls` | `GET /v1/crawls/{id}` | `completed` (others not shown) | `cursor`, `limit`; `retrieve_id` per page | `webhook_url` | `max_pages`, `max_depth` |
| Apify run | `POST /v2/acts/{id}/runs` | `GET /v2/actor-runs/{id}` | `READY`, `RUNNING`, `SUCCEEDED`, `FAILED`, `TIMING-OUT`, `TIMED-OUT`, `ABORTING`, `ABORTED` | dataset items API (offset/limit) | webhooks, 11 retries to ~32 h | memory, concurrency, usage caps per plan |
| Crawl4AI Docker | `POST /crawl/job` -> 202 + `task_id` | `GET /crawl/job/{id}` | `processing`, `completed`, `failed` | whole result in one JSON field | webhook, 5 attempts | `max_pages` 100, `wall_clock_s` 300, queue 1000, 4 workers |
| Crawl4AI Cloud | `/scrape/batch` (up to 50 streamed), `/scrape/jobs` (up to 10,000) | | | | | [read-source: README line 222; not opened further] |
| Tavily | `POST /crawl` | none (sync) | none | whole response | none | `timeout` max 150 s |
| Skyvern task | `POST` run | `GET` run | `created`, `queued`, `running`, `timed_out`, `failed`, `terminated`, `completed`, `canceled` | | webhook [unverified] | |

Sources: Firecrawl docs [read-docs: https://docs.firecrawl.dev/features/crawl ; /webhooks/overview] ; Cloudflare [read-docs: crawl-endpoint page] ; Olostep [read-docs: crawls-endpoint page] ; Apify [read-docs: runs-and-builds, webhooks/actions] ; Crawl4AI [read-source: `job.py`, `utils.py`] ; Tavily [read-docs] ; Skyvern [read-source].

Shape lessons:
- Every async product uses "start returns id, poll, list pages with cursor, optional webhook".
- A job state set and a separate per-URL state set both exist in the best design (Cloudflare).
- Terminal states split into succeeded, failed, cancelled, timed out. Crawl4AI collapses them to two and has no "queued".
- Result retention is short (24 h Firecrawl, 14 days Cloudflare, 1 h Crawl4AI default Redis TTL). It is a product limit, not a technical one.
- Billing is up front on `limit` (Firecrawl 402). A queue product needs a "reserve then settle" step.
- Per-team queue caps return 429 (Firecrawl). Crawl4AI uses 503 (queue full) and 429 (per-principal cap).
- Webhook retry schedules differ: Firecrawl 3 tries over 21 min; Apify 11 tries over about 32 h; Crawl4AI 5 tries.

## 11. Independent and semi-independent comparisons (2025-2026)

| Study | Date | Who | Flag | Finding |
|---|---|---|---|---|
| WCXB: 2,008 pages, 13 extractors (heuristic and neural) | 2026-05-20 | Murrough Foley, arXiv 2605.21097 | INDEPENDENT [paper] | Articles F1 0.93 at best; structured page types 0.41-0.84. Crawl4AI and Firecrawl are not in the paper (per the secondary blog, "no third-party run"). [paper: https://arxiv.org/abs/2605.21097 ; blog: robertz.co] |
| 181 ScrapingHub pages, local | 2026-10-14 | R. Zielinski | INDEPENDENT (one person) | Trafilatura 0.955; Crawl4AI fit_markdown 0.790; Firecrawl onlyMainContent 0.785. Gap is precision (0.66), recall about 0.97. [blog: robertz.co] |
| 1,000 URLs, 7 tools | 2026-10-12 | WebCrawlerAPI | VENDOR | Context.dev 92.1%, Firecrawl 89.7%, WebCrawlerAPI 88.0%; best F1 0.623 is the seller's. [blog] |
| 1,000 URLs | 2026-02-11 (updated 11-18) | Spider | VENDOR | Spider 99.9% / Firecrawl 95.7% / Crawl4AI 90.4%. The post says "Spider led every row". [blog] |
| Firecrawl 1,000-URL dataset | 2026 | fastCRW | VENDOR | fastCRW 63.74%, Crawl4AI 59.95%, Firecrawl 56.04% of matchable URLs (via search snippet). Opposite order to Spider's. [unverified: https://fastcrw.com/blog/firecrawl-vs-crawl4ai-vs-crw] |
| Scrapeway monthly | Nov 2026 | Scrapeway (owner undisclosed) | Unclear | Scrapfly 97%, Firecrawl 82%, WebScrapingAPI 73%, Scrapingdog 70%, ZenRows 67%. [read-docs] |
| Cloud browser stealth, 7 vendors | 2026-09-25 | Browser Use | VENDOR | See section 7. |
| Browser agents on Online-Mind2Web, WebVoyager | 2026 | Steel aggregates self-reports | VENDOR (Steel sells browsers; rows self-submitted) | Browser Use Cloud 97.0%; Stagehand 55-65%. [read-docs: Steel] |

Reading: the rank order of Firecrawl and Crawl4AI flips depending on the author. Each author is a competitor. There is no neutral head-to-head with open methods and open URLs.

## 12. What this means for a queue product (observations only, no design)
- The crawler products treat the queue as an internal detail. Firecrawl hit scale limits on BullMQ/Redis and moved to Postgres. Crawl4AI keeps jobs in process memory. Crawlee uses one file per request locally and an API with locks on Apify.
- Three lock styles appear: Postgres `SKIP LOCKED` + 1 minute cron reaper + 9 stalls (Firecrawl); future-dated `orderNo` + 3 minute lock (Crawlee); none (Crawl4AI). [read-source for all three]
- Stuck-lock bugs appear in all: Crawlee #2849, Firecrawl #5415, Crawl4AI #2205.
- Browser lifecycle bugs appear in all: Crawl4AI #2202, Crawlee #1829 (from file 04), Stagehand v4 rationale.
- Per-request browser context (Firecrawl) is simple. A shared pool with contexts per caller (Crawl4AI 0.9.6) needed a security fix after the fact.
- Self-host vs cloud gap is the business model in four of seven products: Firecrawl (Fire-engine), Skyvern (anti-bot), browser-use (default cloud browser and model), Crawl4AI (cloud "funds the library").

## Gaps / not found
- No independent, open-methods benchmark of Firecrawl vs Crawl4AI vs Crawlee for throughput or memory. All 2026 comparisons are by sellers or one individual.
- Scrapeway ownership not confirmed. I did not find its About page, WHOIS or company record.
- `firecrawl/scrape-evals` repo is gone (404). I could not read its README. The 80.9% figure is from a search snippet.
- Why Firecrawl dropped BullMQ: no official post found. The reason is inference only.
- Apify isolation technology (container, microVM): not stated in the docs I fetched. The Apify Security Whitepaper was not opened.
- Apify queue latency, run start time and storage throughput: no numbers found.
- Crawlee v4 vs v3 benchmark numbers: none. Whether the #2849 lock-loss class exists in v4: not determined.
- Stagehand v3 launch date not captured. Stagehand v4 benchmarks (beyond the blog narrative) not opened.
- BrowserArena stealth board (91%) not opened. The "independent rerun" of Browser Use's stealth bench is not attributed on the page.
- Skyvern cloud pricing and architecture: only snippets and repo files. No Skyvern WebBench methodology read.
- Zyte, Bright Data, ScrapingBee, Jina, Exa, Tavily rows rely on search snippets and one fetched doc each. Prices change often.
- Hacker News threads: the Algolia API did not return JSON from this environment and web search returned no relevant HN threads for Firecrawl or Crawl4AI.
- Crawl4AI Cloud `/scrape/jobs` response shape and states: not read.
- Firecrawl crawl state list beyond `scraping` and `completed`: docs excerpt shows only two; `cancelled` and `failed` are from the NuQ schema and webhooks, not the crawl status doc.
- GitHub search API was rate-limited for part of the run, so the issue sample for Firecrawl and Crawl4AI is not exhaustive.


---

# Part B. Browser infrastructure


Scope: hosted and self-hosted browser infrastructure, from-scratch headless engines, stealth browsers, MCP browser servers, Docker images.
This section extends `06-sandbox-options.md` (section 3.1, 4, 5) and `01-blood-browser-pool.md` (Lightpanda mentions). It does not repeat them.

## 0. Method and tags

- Tags: `[read-source]` I read code or config I cloned. `[read-docs]` I read vendor docs. `[issue]` GitHub issue. `[blog]` blog or article. `[paper]` none found. `[unverified]` only a secondary source, or not checked.
- Benchmarks are flagged VENDOR (the seller of the product ran it), COMPETITOR (a rival ran it), or INDEPENDENT (no stake in the result).
- Clones read (shallow, never built): lightpanda-io/browser `e44e84f`, browserless/browserless `7f676c0`, steel-dev/steel-browser `bd457d0`, ChromeDevTools/chrome-devtools-mcp `f9851ab`, microsoft/playwright-mcp `1c98b42`, h4ckf0r0day/obscura `6dacad9`. All dated 2026-12-22 to 2026-12-28.
- Stars, releases, and contributors come from the GitHub REST API on 2026-12-28. GitHub search was rate limited later in the run. Some issue searches are therefore thin. `[read-docs]` GitHub API: https://docs.github.com/rest
- Registry sizes (section 13) come from the OCI registry APIs. They are compressed layer sizes, not unpacked size.

## 1. Master table: vendor, isolation unit, latency, concurrency, price, self-host, licence

Latency column: V = vendor figure, I = independent figure, n/p = none published. "Start" means time to a usable CDP endpoint unless noted.

| Vendor | Isolation unit | Per-session start latency | Max concurrency (default / top plan) | Price | Self-host | Licence |
|---|---|---|---|---|---|---|
| Lightpanda (self-run) | One OS thread plus one browser instance per CDP connection, all in one process (since Feb 2026). Older model: one process per client. | CLI fetch 18 ms (I, RPi 5); CDP port open 27-48 ms (I); 33-36 ms (I) | `--cdp-max-connections` default 16; benchmark ran 25 to 100 processes | Free. Commercial licence: contact sales | Yes | AGPL-3.0, or paid commercial licence |
| Lightpanda Cloud | Not documented | n/p | Free 5; Builder 30; Enterprise custom | Free 10 h/month; $19/month for 300 h then $0.08/h | Cloud, or self-host | same |
| Browserless OSS image | One Chrome process per WebSocket session, own user-data-dir and TMPDIR | n/p | `CONCURRENT` default 10, `QUEUED` default 10 | Free under SSPL; commercial licence for closed use | Yes | `SSPL-1.0 OR Browserless Commercial License` |
| Browserless Cloud | Same engine, managed | n/p (competitor benchmark has no published numbers in text) | Free 2; $25 plan 10; $140 plan 40; $350 plan 100 | ~$0.24/h to ~$0.18/h overage; session cap 2 to 60 min | Enterprise: licensed self-host | proprietary service |
| Steel (steel-browser) | One Chrome per container. Code holds one `activeSession`. | n/p | 1 session per container [read-source]; cloud Launch 10, Scale 100, Enterprise 1,000+ | Cloud: $0.10/h (Launch), $0.08/h (Scale $250/month) | Yes (Docker) | Apache-2.0 |
| Browserbase | Own VM per session, own subnet, destroyed after session (vendor claim) | n/p | Free 3; Developer 25; Startup 100; Scale 250+ | Free; $20/month (100 h, then $0.12/h); $99/month (500 h, then $0.10/h) | No (Stagehand SDK is MIT) | proprietary service; Stagehand MIT |
| Kernel | One Unikraft unikernel VM per browser, standby snapshots | "<20 ms cold start" (V; same page heading says "sub-millisecond") | Free 5; Hobbyist 10; Start-Up 150 (up to 500 with packs) | Headless $0.06/h; headful $0.48/h (per-second rates); plans $0/30/200 per month | No | proprietary service |
| Cloudflare Browser Run | One Cloudflare Containers instance (a microVM) per browser, assigned exclusively | n/p; pre-warmed regional pools | Free 3; Paid default 200; 3 new browsers per second | 10 h free then $0.09/h; 10 concurrent included then $2 per extra (monthly average of daily peak) | No | proprietary. Kitesurf engine is Apache-2.0 |
| Anchor Browser | "Dedicated, ephemeral VM per session" (vendor claim) | Connect time "several times higher" than 3 rivals (COMPETITOR chart, no numbers in text) | Free 5; Starter 25; 50; Growth 200; Enterprise 500+ | Credit based (price not captured) | BYOC page exists `[unverified]` | proprietary service |
| Hyperbrowser | "Isolated containers" from pre-warmed pools (vendor blog, no runtime named) | n/p | Free 1; Startup 25; Scale 100; Enterprise 1,000+ | $0.10/h browser time; $30 and $100 plans | No (competitor claim) | proprietary service |
| Airtop | n/p | n/p | Free 3; Starter 3; Pro 30 (aggregator sites) `[unverified]` | $26-29, $80, $342 per month (aggregators disagree) `[unverified]` | n/p | proprietary |
| Bright Data Browser API | n/p | n/p | "Unlimited" (vendor) | From $5/GB (page snippet); $8.40/GB pay as you go (aggregators) | No | proprietary |
| Zyte API | n/p | n/p | n/p | Browser-rendered $1.01-$16.08 per 1,000 responses | No | proprietary |
| Obscura | Process per page (cold) or CDP server | n/p (vendor: 51-86 ms per cold page fetch on fixtures) | n/a | Free; "Obscura Cloud" announced | Yes | Apache-2.0 |
| Moli (Lexmount) | One process, 171 threads at 25 workers | CDP port 33-34 ms (I) | n/p | Free | Yes | Apache-2.0 |
| Kitesurf (Cloudflare) | One V8 isolate per navigation (PageScript) plus renderer isolate | 1,288 ms server start; ~490 ms per local nav (I, local workerd) | Per-account beta limits | Free in beta | Yes, local workerd image | Apache-2.0 |
| Camoufox | Process per browser (Firefox fork) | n/p | n/a | Free | Yes | MPL-2.0 |

Sources for the table are in each section below. Browserless Cloud prices: https://www.browserless.io/pricing `[read-docs]`.

## 2. Lightpanda

### 2.1 Design summary

- Browser written in Zig. It embeds V8, libcurl, and html5ever. It has its own DOM and, since 1.0.5, a layout engine. `[read-source]` README and `src/browser/layout.zig`. https://github.com/lightpanda-io/browser
- Interfaces: CDP server, WebDriver Classic, WebDriver BiDi, MCP over stdio, a CLI `fetch`, and a built-in LLM agent. `[read-source]` README.
- No pixel rendering. PNG and PDF are text/layout renderings. `[read-source]` README ("text-only rendering"); `[blog]` https://computingforgeeks.com/install-lightpanda-headless-browser-linux/
- Web API surface at HEAD (my clone, 2026-12-28): `src/browser/webapi` has 124 entries. It includes canvas (2D classes and WebGL class files), WebAudio, Worker, SharedWorker, ServiceWorker, WebSocket, EventSource, IndexedDB-related code, ResizeObserver, IntersectionObserver. `[read-source]`
- That HEAD list is newer than the 1.0.11 test below. In the 1.0.11 test, 2D canvas failed. Treat the source list as "code exists", not "works". `[blog]` https://pawelmiech.com/ai/browser/web-scraping/benchmark/2026/12/27/lightpanda-vs-kitesurf-vs-chrome.html
- Maturity of the Web API claim: Lightpanda says it passes 1.76 million of 2.2 million WPT subtests (80%) and that Chrome passes 98%. VENDOR. `[blog]` https://lightpanda.io/blog/posts/benchmarking-ai-native-headless-browsers
- Obscura says its Full tier is 67.6% of a subset of 893,328 subtests. Lightpanda says its own run of Obscura 0.2.5 on the full suite gave 30%. Two vendors, two denominators. No independent WPT run found. `[blog]` same URL; https://github.com/h4ckf0r0day/obscura-benchmark

### 2.2 Pooling

- Since 27 Feb 2026 one Lightpanda process serves many CDP clients. Each connection gets a dedicated OS thread and its own browser instance. V8 Platform and an arena pool are shared between connections. `[blog]` https://lightpanda.io/blog/posts/how-we-built-multiclient
- Source confirms: `Server.zig` has `Worker.Pool` with capacity `config.maxConnections()`, and "One thread driving a Browser". Workers are detached threads. `[read-source]` `src/server/Server.zig` lines 676-713, 1434-1510.
- At HEAD there is also an HTTP WebDriver session model: `DELETE /session/{id}` ends a worker, and an idle reaper ends sessions with no link. Default `--http-session-timeout` is 60 s in serve mode. `[read-source]` `Server.zig` 722-736; `Config.zig` 487.
- `Worker` also has a `guests` list ("CDP connections that joined this worker's browser"). `[read-source]` `Server.zig` 1451. Open proposal #5034 (2026-12-07) still says "each CDP WebSocket gets its own browser" and asks for shared browsers. So sharing is partial or new. `[issue]` https://github.com/lightpanda-io/browser/issues/5034
- One browser context per CDP connection. A second `createBrowserContext()` on the same connection fails. Default connection cap 16 (`--cdp-max-connections`). Both limits still held in 1.0.6. `[blog]` computingforgeeks (INDEPENDENT); `[read-source]` `Config.zig` 483; `[issue]` #882 (2025-07-11, open) https://github.com/lightpanda-io/browser/issues/882

### 2.3 Isolation

- Isolation is thread plus arena, not process. The vendor says so: "By abandoning isolation, you complicate your code..." and "another sandbox doesn't offer a particular advantage" because Lightpanda already runs in a container or VM. `[blog]` how-we-built-multiclient.
- The panic handler calls `std.process.abort`. Any panic on any thread ends the whole process and all other connections. `[read-source]` `src/crash_handler.zig` (overrides `panic`, prints "Lightpanda has crashed", aborts). The inference "one bad page kills all sessions in the process" follows from the code and the vendor statement. `[read-source]`
- Docker image: `debian:stable-slim`, `tini`, non-root user uid 1000. The code comment says the serve endpoint "currently has no authentication" (issue #3452). `[read-source]` `Dockerfile` 74-83.
- Serve mode can listen on a Unix socket with mode 0600. `[read-source]` README.

### 2.4 Memory limits

- `--v8-max-heap-mb` sets the V8 heap cap per browser instance. Values under about 16 are clamped. Default is the V8 default. `[read-source]` `src/help.zon` 690-693.
- Fixed caps: 128 JS contexts per environment (`MAX_CONTEXTS`), 1 MiB CDP message size, 128 pending connections. `[read-source]` `Env.zig` 48; `Config.zig` 484-486.
- No cgroup or RSS-based cap in the browser. A host cgroup is the only hard limit. `[read-source]` (I grepped `Config.zig`; none found)
- Design choice that matters: DOM nodes live in the page arena and are never freed until the page closes. Maintainers closed #2460 as intentional. `[issue]` https://github.com/lightpanda-io/browser/issues/2460
- Follow-up #5192 (2026-12-15, open) reports unbounded growth and an OOM kill of the whole `serve` process in a long-lived Vue SPA on 1.0.9. `[issue]` https://github.com/lightpanda-io/browser/issues/5192
- #5103 (open): removed iframes keep their JS context. The 128th iframe throws `TooManyContexts`. `[issue]` https://github.com/lightpanda-io/browser/issues/5103

### 2.5 Recycling, crashes, zombies

- Recycling is by connection or session end. Closing the page frees the arena. No age-based or page-count recycling in the browser. `[read-source]` (not found in `Server.zig` or `Config.zig`)
- Watchdog thread: terminates JS that stays busy for `--watchdog-ms` (default 30,000). In serve mode the CDP connection is then closed. `[read-source]` `src/Watchdog.zig`; `help.zon` 701-707.
- TCP keepalive and `CDP_TCP_USER_TIMEOUT_MS` 10,000 detect dead peers. `[read-source]` `Config.zig` 41; `Server.zig` 442-446.
- Zombies: the vendor says one process means "process termination is guaranteed to collect all resources (and you won't leave zombies in the wild)". `[blog]` https://lightpanda.io/blog/posts/how-we-built-multiclient. Not tested by an independent source.
- Telemetry is on by default (`LIGHTPANDA_DISABLE_TELEMETRY=true` turns it off). `[blog]` https://theterminal.space/software/lightpanda-9x-benchmark-vendor-run-agent-test (reading the README); I also saw `src/telemetry` in the clone `[read-source]`.

### 2.6 Documented failure modes (issues with numbers)

| # | Date | State | Problem |
|---|---|---|---|
| 5034 | 2026-12-07 | open | One browser per CDP socket; multi-client Playwright setups need a relay |
| 5192 | 2026-12-15 | open | Unbounded memory growth, OOM kills whole `serve` process |
| 5103 | 2026-12-10 | open | `TooManyContexts` after 127 add/remove iframe cycles |
| 4042 | 2026-10-18 | closed | `MessageChannel` loop delays a 100 ms fetch to ~1 s (1,002 ms vs 105 ms in Chromium) |
| 2460 | 2026-05-14 | closed | DOM nodes never freed until page close (closed as by design) |
| 2622 | 2026-06-03 | closed | Double-free in async script arena on aborted fetches |
| 1869 | 2026-03-16 | open | Cloudflare Turnstile widget fails with error 300030 |
| 1370 / 1904 | 2026 | open | Fatal on arm64 64k-page kernels; Docker boot fail on Synology |
| 5449 / 5448 | 2026-12-25 | open | `Page.handleJavaScriptDialog` always -32000; iframes off by default leave `contentWindow` null |
| 882 | 2025-07-11 | open | Multi contexts per connection not supported |

Sources: `https://github.com/lightpanda-io/browser/issues/<number>`. I listed 86 open issues on 2026-12-28 and filtered for crash words. Only 1370, 1904, and 5192 matched, so the open list is mostly layout and Web API gaps `[issue]`.

### 2.7 Benchmarks, flagged

| Claim | Who ran it | Flag | When | Workload | Result |
|---|---|---|---|---|---|
| 9x faster, 16x lighter | Lightpanda | VENDOR | Jan 27 2026 | 933 demo pages (Amiibo site, own host), 25 parallel. LP = 25 processes, Chrome = 25 tabs. EC2 m5.large (README, blog) or m5.xlarge (docs) | 4.81 s / 123 MB vs 46.70 s / 2.0 GB. Chrome 1 tab: 82.83 s / 1.3 GB. LP 1 process: 51.68 s, so 1.6x. https://lightpanda.io/blog/posts/from-local-to-real-world-benchmarks |
| 4.5 s vs 11.5 s (Obscura) vs 17.4 s (Moli) | Lightpanda | VENDOR | Oct 19 2026 | 940 pages, 25 tabs, LP 1.0.1, Obscura 0.2.5, Moli 1.1.18 | LP peak 109 MB vs 201 MB (Obscura) vs 230 MB (Moli). https://lightpanda.io/blog/posts/benchmarking-ai-native-headless-browsers |
| Tir labs: 83% less CPU-seconds, 10M+ pages/day, 7,500 concurrent instances | Lightpanda blog quoting a customer | VENDOR (customer testimonial, no method) | Dec 17 2026 | Production K8s scraping | https://lightpanda.io/blog/posts/how-tir-labs-cut-scraping-compute-with-lightpanda |
| 12.7x less memory, 3.5x-4.4x faster at 25 workers | ComputingForgeeks | INDEPENDENT | Oct-Dec 2026 | 50 URLs (books.toscrape + quotes.toscrape), 4 vCPU 8 GB Proxmox VM, LP 1.0.2, Chrome 156, median of 3, puppeteer-core 25.16 | 25 workers: 4.5 s / 195 MB PSS vs 19.6 s / 2,477 MB. 1 worker: LP 31.6 s vs Chrome (images off) 21.0 s, so LP slower. https://computingforgeeks.com/install-lightpanda-headless-browser-linux/ |
| 1.04 s vs 14.86 s at 25 workers | ComputingForgeeks | INDEPENDENT | 2026-11-30 | Same 50 pages, LP 1.0.6, Moli 1.1.28, Chrome 158, 4 vCPU EPYC VM | LP 190 MB vs Chrome 2,369 MB peak PSS. 30-site JS render set: LP 30/30 useful, Chrome 30/30, Moli 29/30. https://computingforgeeks.com/moli-headless-browser-linux/ |
| LP 1.6x faster at 1 tab; real sites 2.2x faster per site, 82% less RAM | Pawel Miech | INDEPENDENT | 2026-12-27 | RPi 5 (4 GB, arm64), LP 1.0.11 vs Debian Chromium 154 full (not headless shell), 19 sites with 3/3 successes, selector polling, memory = PSS. Details below. | https://pawelmiech.com/ai/browser/web-scraping/benchmark/2026/12/27/lightpanda-vs-kitesurf-vs-chrome.html |
| LP 44-48% of Chrome CPU, 37-51% of memory; wall time "neither consistently faster" | Bright Data (sells scraping, no stake in LP) | INDEPENDENT-ish | 2026 | 16 public pages, Apple M3 Debian container, LP 1.0.2 vs Chrome 156 headless shell | https://brightdata.com/blog/comparison/lightpanda-vs-playwright-and-headless-chrome |
| Success 36.8% on 10 sites (rank 7 of 15 by success; 6 of 15 overall, 43.9/100); fingerprint 38/100 (rank 10) | ScrapeOps | INDEPENDENT (sells proxies) | tested Dec 2 2026, LP 1.0.2 | 5,780 requests, 10 sites, residential proxy, 30-day window | https://scrapeops.io/web-scraping-tools/lightpanda/ |

Pawel Miech details `[blog]`, 2026-12-27, tables median, Raspberry Pi 5:
- Cold start (CLI fetch of a local static page): LP 18 ms, Chromium 683 ms. Server start to `/json/version`: LP 72 ms, Chromium 412 ms.
- Warm local page ready: LP 10 ms, Chromium 87 ms.
- 19 real sites median time to selector: LP 227 ms, Chromium 526 ms (LP faster on 16 of 19; per-site ratio median 0.46x, range 0.08x-1.45x).
- Memory PSS: idle LP 16 MB vs Chromium 401 MB (16 processes); five real pages LP 174 MB vs 968 MB.
- Sites loaded in 3/3 runs: LP 23 of 24, Chromium 21 of 24.
- Edit the same day: LP does not download external stylesheets, images, or iframes by default. Chromium did. On a MacBook with Chrome 159, with stylesheets on, the median per-site ratio went from 0.55x to 0.84x and LP was faster on 13 of 21 sites (not 16). Memory with stylesheets on was not measured.
- Playwright checks: 8 full + 2 partial of 12 on defaults (after edit). Only 2D canvas failed.
- Two more tests are cited only through this post and I could not find them: "Doccraft (Oct 2026)" and "The GEO Community (Aug 2026)". `[unverified]` The GEO claim: LP cut median time 28.8% and peak memory 95.3%, and had 2 severe content omissions in 29 pages (6.9%).

Other independent notes `[blog]`:
- The Terminal (AI-written site) says the README (m5.large) and docs (m5.xlarge) disagree on the test machine. Wavect (Aug 1, updated Sep 2) "did not independently reproduce" the benchmark. https://theterminal.space/software/lightpanda-9x-benchmark-vendor-run-agent-test ; https://wavect.io/blog/lightpanda-headless-browser-ai-agents/
- AssistantBench in the vendor docs: agent-browser with Chromium and with Lightpanda both scored 57.6%. Lightpanda's own MCP reached 66.7%. The lift is from tools, not the engine. GAIA: 81.1% vs 84.9%. VENDOR, reported by The Terminal.

So: the "independent re-runs published December 2026" are (a) Pawel Miech, Dec 27, Raspberry Pi, and (b) the ComputingForgeeks tables (December re-check of install steps; benchmark dated October with 1.0.2, plus a Nov 30 run with 1.0.6). Neither re-ran the 933-page Amiibo crawl. I found no independent run of the vendor suite itself.

### 2.8 "Beats X at Y"

| Claim | Independent support? |
|---|---|
| Less memory than Chrome | YES. Four independent sources agree: 10-13x (CFG), 82-96% (Pawel), 49-63% less (Bright Data), 12x. Ratio depends on page weight and on stylesheets being skipped. |
| 9x faster than Chrome (25 parallel) | PARTLY. CFG: 3.5x-4.4x (Oct), 14x (Nov 30, tiny pages). Pawel: 1.6x at 1 process matches vendor; real sites 2.2x faster, then 1.2x after stylesheets on. Bright Data: no consistent win. One worker: Chrome images-off was faster in CFG. |
| Beats Obscura 2.6x, Moli 3.9x | VENDOR only for Obscura. For Moli: CFG independent shows LP 1.04 s vs Moli 11.86 s at 25 workers (11x), consistent in direction. |
| Obscura (Rust) beats LP | VENDOR only (Obscura README chart: Obscura 4.67 s, Blood Browser 5.94 s, Lightpanda 7.40 s, Chrome 35.70 s on 997 pages). Contradicts LP's own run. No independent run. https://github.com/h4ckf0r0day/obscura |
| Works as drop-in Chrome replacement | NO. ScrapeOps 36.8% success and 38.1% blocked; Pawel: no pixels, CSS skipped by default; GEO (unverified) omissions. |

### 2.9 Licence, funding, maturity

- AGPL-3.0-only by default; `LICENSING.md`. A CLA is required (`CLA.md`). Commercial licence "without AGPL obligations" on the pricing page. `[read-source]`, `[read-docs]` https://lightpanda.io/pricing
- Funding: pre-seed announced 2025-06-10, led by ISAI with Kima, Factorial, Prototype Capital and angels; amount not stated in the post. `[blog]` https://lightpanda.io/blog/posts/lightpanda-raises-preseed . A "$4.5M seed" appears on one aggregator and is `[unverified]`: https://www.trysignalbase.com/news/funding/lightpanda-raises-45m
- Stars 43,977; forks 2,263; 149 open issues+PRs. `[read-docs]` GitHub API.
- Releases: 1.0 on 2026-10-02 ("out of beta"). 1.0.6 on Nov 27, 1.0.7 on Dec 4, 1.0.8 Dec 11, 1.0.9 Dec 14, 1.0.10 Dec 18, 1.0.11 Dec 25. About one release per week, each with an `-rc` first. `[read-docs]` GitHub API releases; https://lightpanda.io/blog/posts/lightpanda-1-0
- Bus factor: top contributors by commit count are karlseguin 6,171, krichprollsch 2,451, arrufat 1,970, mookums 733, nikneym 643. Three people hold about 10.6k of roughly 11.4k+ commits. `[read-docs]` GitHub API contributors; total commits 11,413 on Oct 30 per The Terminal.
- Dockerhub image sizes: `nightly-glibc` 32 MB, `nightly-musl` 31 MB, default `nightly` 61 MB (compressed). A musl tag exists. The Terminal says glibc binaries "fail on musl". That claim is out of date for the Docker tags. `[read-docs]` Docker Hub API.

## 3. Other from-scratch engines (2026 entrants)

### 3.1 Obscura (h4ckf0r0day)

- Rust plus V8, CDP and MCP, Apache-2.0. Created 2026-04-13. 45,724 stars on 2026-12-28. Releases 0.2.6 (Oct 31) to 0.3.0 (Dec 27). `[read-docs]` GitHub API; https://github.com/h4ckf0r0day/obscura
- Bus factor: SGavrl has 1,721 commits; the repo owner h4ckf0r0day has 34. `[read-docs]` GitHub API contributors. One non-owner author writes almost all code.
- Docker image `distroless/cc:nonroot`, uid 65532, about 101 MB compressed amd64. `[read-source]` README; Docker Hub API.
- Isolation: "cold process per page" is the normal model per its benchmark repo. `[read-source]` `obscura-benchmark/compare/README.md`.
- Vendor numbers: Obscura 81 ms / 30 MB vs Chrome 815 ms / 190 MB on a React fixture. WPT Core 83.3%. `[read-source]` obscura-benchmark README (run 2026-09-11, commit `01e1caa`). VENDOR.
- Independent: ScrapeOps success 28.1% (below Lightpanda 36.8%). Pawel Miech earlier test: Obscura started 31x faster but loaded real sites 2.4x slower than Chrome (quoted in the Dec 27 post; the earlier post I did not fetch) `[blog]` `[unverified]` for the earlier numbers.
- Crash issues: #1472 (2026-11-07, closed) SIGSEGV in `obscura serve` on medium.com, 10 crashes in 2 days, CDP connections killed. #1012 (2026-09-18, closed) SIGSEGV in `promise_reject_callback`. Open: #878, #925 (challenge pages), #643. `[issue]` https://github.com/h4ckf0r0day/obscura/issues/1472
- The README lists "Obscura Cloud" as in progress. No price. `[read-source]`
- Stealth: `--stealth` build with BoringSSL transport. Optional. `[read-source]` README. No independent TLS fingerprint result found.

### 3.2 Moli (lexmount/moli)

- Rust plus V8, Apache-2.0. Created 2026-08-10. 25,638 stars. Releases 1.1.35 to 1.1.37 in Dec 2026 (nearly daily). `[read-docs]` GitHub API.
- One process. At 25 workers: 171 threads, 145-338% CPU. `[blog]` INDEPENDENT https://computingforgeeks.com/moli-headless-browser-linux/
- Independent ratio: ~15% of Chrome memory at 25 workers (355 vs 2,369 MB PSS), 40-68% of Chrome CPU (README claims 15%). Throughput peaked at about 9.7 pages/s near 10 workers then fell.
- ScrapeOps ranks Moli first by success rate (54%). https://scrapeops.io/web-scraping-tools/lightpanda/ (comparison table)

### 3.3 Kitesurf (Cloudflare)

- Announced Aug 2026. Open-sourced Nov 12-13, 2026, Apache-2.0. First commit May 2026 per the blog; GitHub repo created 2026-09-30 (probably a re-publish). 3,001 stars. `[blog]` https://blog.cloudflare.com/kitesurf/ ; `[read-docs]` GitHub API.
- Architecture: Rust core compiled to WebAssembly (Blitz for layout, Stylo for CSS, optional Boa JS) inside V8 isolates on workerd. Each navigation gets a fresh `PageScript` isolate; rendering is a separate stateless isolate over Workers RPC. `[blog]` Pawel summarising the repo; https://blog.cloudflare.com/kitesurf/
- Vendor candour: "Chromium wins the stopwatch"; wins on CPU and memory by 3-7x on Workers. Lightpanda cites Cloudflare numbers: 37 MB / 411 ms CPU vs 266 MB / 1.33 s CPU; page time 967 ms vs 884 ms. `[blog]`
- Independent (local workerd, RPi 5): 1,288 ms start, 360 MB idle, +520 MB for five pages, 3.4x slower than Chromium. `[blog]` Pawel. Allscreenshots (Nov 2026): 39 of 50 vs 37 of 50 screenshot successes, 2.43x latency (quoted, not opened) `[unverified]`.
- Not supported yet: video, WebGL, bot-challenge handshake with real TLS fingerprints, long authenticated sessions. `[blog]` https://blog.cloudflare.com/kitesurf/
- Availability in Browser Run: add `browser=kitesurf` to the endpoint; free during beta behind account limits. `[read-docs]` https://developers.cloudflare.com/browser-run/kitesurf/

### 3.4 Blood Browser in third-party comparisons

- Obscura's README chart (alt text) lists "Blood Browser 5.94 s" for a 997-page crawl, second after Obscura and ahead of Lightpanda 7.40 s and Chrome 35.70 s. VENDOR (Obscura). Method not in the repo files I read. `[read-source]` `obscura/assets/benchmark.svg` (title and desc).
- The earlier Blood report has its own numbers (933 pages, 3.8 s vs 14.5 s Chrome, 29 MB vs 1,011 MB). Those are the project's own. This is the only third-party chart I found that includes Blood Browser. No independent run found. See `01-blood-browser-pool.md`.
- Lightpanda's Oct 19 comparison does not include Blood Browser. `[blog]`

### 3.5 Ladybird and Servo for headless use

- Ladybird: alpha builds for macOS and Linux on 2026-11-23. Warnings: some sites fail, some crash, "no promises about security". Alpha supports WebDriver. 72,904 stars, BSD-2-Clause. `[blog]` https://www.omgubuntu.co.uk/2026/11/ladybird-browser-enters-alpha ; `[read-docs]` GitHub API. A third-party mirror says WebDriver needs site isolation disabled and has a `--headless` flag `[unverified]`.
- Servo: `servo` crate 0.1.0 published on crates.io on 2026-04-13. Embedding API with `ServoBuilder`, `WebView`, pixel readback. Later versions reported up to 0.5.0 `[unverified]`. 39,227 stars, MPL-2.0. `[blog]` https://servo.org/blog/2026/04/13/servo-0.1.0-release/
- Lightpanda uses `html5ever` from the Servo project. `[read-source]` README.
- I found no independent headless pool benchmark for Ladybird or Servo.

## 4. Browserless

### 4.1 Licence and packaging

- LICENSE: "dual-licensed under the MongoDB Server-Side Public License OR the browserless commercial license". `SPDX-License-Identifier: SSPL-1.0 OR Browserless Commercial License`. Closed-source commercial products or closed CI need the commercial licence. `[read-source]` `LICENSE`.
- GitHub API reports `NOASSERTION` for the licence. SSPL is not OSI-approved open source. `[read-docs]` GitHub API.
- Images: `ghcr.io/browserless/chromium` (about 1,066 MB compressed, v2.68.0 era) and `ghcr.io/browserless/multi`. The Docker Hub `browserless/chrome` repo is the old v1 line, last updated 2024-02-16, "free for non-commercial uses", about 1.2 GB. `[read-docs]` registry APIs. https://hub.docker.com/r/browserless/chrome
- BrowserQL, stealth, and CAPTCHA are in the licensed Enterprise image, not the OSS one. `[blog]` https://www.browserless.io/platform/self-hosted
- Releases: v2.68.0 on 2026-12-25, v2.67.0 Dec 22, v2.66.1 Dec 18. Several per month. Human commits: joelgriffith 1,683, artiom 146, andyMrtnzP 75; the rest are bots. 14,074 stars. `[read-docs]` GitHub API.

### 4.2 Queue and concurrency settings `[read-source]` `src/config.ts` 257-294, `src/limiter.ts`

| Env var | Default | Meaning |
|---|---|---|
| `CONCURRENT` (`MAX_CONCURRENT_SESSIONS`) | 10 | Sessions that run at once |
| `QUEUED` (`QUEUE_LENGTH`) | 10 | Requests that wait. More than `CONCURRENT + QUEUED` returns 429. |
| `TIMEOUT` (`CONNECTION_TIMEOUT`) | 30000 ms | Per-connection lifetime. Job timeout fires `handleJobTimeout`. |
| `HEALTH` | false | Pre-request health check |
| `MAX_CPU_PERCENT` / `MAX_MEMORY_PERCENT` | 99 / 99 | Health check thresholds |
| `RETRIES` | 5 | Launch retries |
| `CHROME_SANDBOX` | off | Keep Chrome sandbox flags |
| `KEEP_ALIVE`, `PREBOOT_CHROME` | | Listed in the enum |

- Health check: when `HEALTH` is on, each new request first reads CPU and memory. If either is over the limit, it returns `TooManyRequests("Health checks have failed, rejecting")` and calls `FAILED_HEALTH_URL`. `[read-source]` `limiter.ts` 343-361. It reads cgroup v2 files (`/sys/fs/cgroup/cpu.max`, `cpu.stat`) when present. `[read-source]` `src/monitoring.ts`.
- The README example uses `--shm-size=2g`, `CONCURRENT=5`, `TIMEOUT=900000`, and notes the default 30 s cap is too low for agents. `[read-source]` README 176-180.

### 4.3 Isolation, recycling, zombies

- One browser launch per session. `/chromium/agent`: "Each connection gets its own browser". `[read-source]` README 170-172.
- Every launch gets its own `--user-data-dir` and its own `TMPDIR`. Comment: scratch left behind on SIGKILL stays inside a session-owned dir that can be reclaimed. `[read-source]` `src/browsers/index.ts` 1222-1245.
- A sweeper timer (`orphanedDataDirSweeper`) retries deleting dirs that could not be removed. `close()` always runs data-dir cleanup in a `finally`, even if `browser.close()` rejects. A browser that dies on its own (OOM, segfault, SIGKILL) triggers "closed unexpectedly, cleaning up". `[read-source]` `browsers/index.ts` 156-179, 855-868, 1388-1398.
- `keepUntil` lets a session survive client disconnect for a set time. `[read-source]` `browsers/index.ts` 772-789.
- Sandbox: `applySandboxPolicy` strips `--no-sandbox`, `--disable-setuid-sandbox`, `--no-zygote` when `CHROME_SANDBOX` is on. The image runs as `blessuser` (uid 999) with `dumb-init`. `[read-source]` `src/browsers/sandbox.ts`; `docker/base/Dockerfile` 13-55.
- Issues: #5680 (2026-11-12, closed) stale `SingletonLock` after SIGKILL blocks every later launch on a persistent profile. #5591 (2026-09-18, closed) timed-out sockets look like a crash (no close frame). #1479 (2021, closed) memory leak in the main process. #4792 (2025-06-20, closed) unauthorised connection crashes the container. `[issue]` https://github.com/browserless/browserless/issues/5680
- Benchmarks: Browserless runs its own hosted-browser benchmark vs Anchor, Browserbase, Hyperbrowser (10 runs, `example.com`, `puppeteer.connect` time, `newPage` time, `goto` time). It says Browserless is best on navigation, Hyperbrowser connects fastest, Anchor is 2-2.5x slower. Numbers are in chart images only. COMPETITOR for three of the four. https://www.browserless.io/blog/how-fast-is-your-hosted-browser-a-practical-benchmark-for-automation-workloads
- Pricing and concurrency: see table 1. Free session cap 2 min; $25 plan 15 min; $140 plan 30 min; $350 plan 60 min. `[read-docs]` https://www.browserless.io/pricing

## 5. Steel (steel-dev/steel-browser)

- Apache-2.0, 8,161 stars, 1,044 forks, releases all marked beta: v0.5.7-beta on 2026-12-04, v0.5.5 Oct 31, v0.5.4 Aug 25, v0.5.3 Apr 24. Cadence about one per 1-3 months. Contributors: fukouda 135, junhsss 49, danew 44. `[read-docs]` GitHub API. Small team.
- Architecture: a Fastify API in front of one Puppeteer-managed Chrome per container. `SessionService` holds `public activeSession: Session` (single). `endSession()` relaunches the browser. `[read-source]` `api/src/services/session.service.ts` 67, 281-300; `cdp/cdp.service.ts` (`launchQueue`, `LAUNCH_TIMEOUT_MS = 60_000`).
- The architecture doc says "Session Concurrency: Multiple simultaneous sessions" and lists "Horizontal Scaling: Multiple Steel instances" as a future option. The code has one active session. The two statements conflict. `[read-source]` `docs/ARCHITECTURE.md` 300-310.
- Isolation: per session `userDataDir` under tmp (default `steel-chrome`). No container, VM, or cgroup per session in OSS. Cloud isolation is not documented. `[read-source]`
- Memory limits: none in code I read. Issue #247 (2026-01-19, open): 2-3 concurrent tabs in one session time out. No resource spec given. `[issue]` https://github.com/steel-dev/steel-browser/issues/247
- Other issues: #322 (2026-07-07, open) Docker launch fails on dbus; #295 (2026-05-11, open) fingerprint generation fails after 10 attempts; #408 (closed) API crashes if Java is missing and `isSelenium` is set; #388 (closed) CDP connection leak. `[issue]`
- Cloud pricing: Launch $0 + usage (10 concurrent, 1 h sessions, $0.10/h); Scale $250/month (100 concurrent, 6 h sessions, $0.08/h, $100 credits); Enterprise 1,000+ concurrent, 24 h sessions. Proxy $10/GB then $6/GB; CAPTCHA $3 / $1 per 1,000. `[read-docs]` https://steel.dev/pricing
- Independent number: ScrapeOps success 43.5% (rank 6 of 15 open-source by success rate), memory per browser about 315 MB. https://scrapeops.io/web-scraping-tools/lightpanda/

## 6. Browserbase

- Isolation claim: "Dedicated VM per browser, own subnet, destroyed after every session". Sizes Regular, Large (x2), X-Large (x4). `[read-docs]` https://www.browserbase.com/browsers . No hypervisor named on that page. Its May 2026 blog explains Firecracker in general terms (125 ms boot, 5 MiB VMM). It does not say Browserbase uses Firecracker for browsers. `[blog]` https://www.browserbase.com/blog/what-is-firecracker
- Their argument: Chromium in a container sandbox shares the host kernel; a microVM adds a hardware boundary at the cost of an orchestration layer. Browsers "leak memory" and need "pooling, recycling, and sane timeouts". VENDOR argument. `[blog]` https://www.browserbase.com/blog/why-you-can-t-just-run-chromium-in-a-sandbox ; https://docs.browserbase.com/platform/browser/getting-started/production-browsers
- Pricing (read 2026-12-28): Free 3 concurrent, 1 browser hour, 15 min per session; Developer $20/month, 25 concurrent, 100 h then $0.12/h billed per ms; Startup $99/month, 100 concurrent, 500 h then $0.10/h; Scale 250+ concurrent. Proxies $12/GB then $10/GB. `[read-docs]` https://www.browserbase.com/pricing
- Start latency: none published by Browserbase. Browserless's competitor test places Browserbase mid-pack on connect and fastest on `newPage`. COMPETITOR. No numbers in text.
- Stagehand (MIT, 26,432 stars, 534 open issues) is the SDK. Not a pool. `[read-docs]` GitHub API. `open-operator` repo is archived. `[read-docs]`
- Failure modes: no public issue tracker for the service. `[unverified]`

## 7. Kernel (onkernel)

- Architecture: Chromium in a "dedicated Unikraft-based unikernel" per browser. Standby mode snapshots state when idle and restores "in milliseconds". `[read-docs]` https://docs.onkernel.com/info/unikernels . The same page says "less than 20 milliseconds" under a heading "Sub-millisecond cold starts". VENDOR, internally inconsistent.
- Third-party summary (ZenML, via search): GPU browsers use QEMU because Firecracker does not support device passthrough; VMs are pinned to hosts. `[unverified]` https://www.zenml.io/llmops-database/fast-open-source-infrastructure-for-ai-agents-to-access-the-internet
- Limits and pricing `[read-docs]` https://www.kernel.sh/docs/browsers/concurrency-and-limits ; https://www.kernel.sh/docs/info/pricing :
  - Concurrent browsers: Free 5, Hobbyist 10, Start-Up 150, Enterprise custom. Scaling packs add 25 for $100/month, up to 500. Reserved pool capacity and standby browsers still count against the limit.
  - Memory per browser fixed at create: headless 1, 2, or 4 GiB; headful 8 or 16 GiB. When memory runs out "the kernel kills a Chromium process and the page fails with `Page crashed` or `Target crashed`". One heavy page can do it alone.
  - Browser `timeout_seconds` default 60, max 259,200 (72 h). Pool `timeout_seconds` default 600. Browser creation has its own per-minute rate limit; pool acquire is exempt.
  - Rates: headless $0.0000166667/s ($0.06/h), headful $0.0001333336/s ($0.48/h), GPU $0.0008000016/s ($2.88/h). Plans $0, $30, $200 per month with $5, $10, $50 credits.
- Kernel pools: browsers in a pool are pre-created, idle ones are free of usage charges. This is the only vendor I read with an explicit "pool" object, create-rate separation, and per-browser memory classes. `[read-docs]`
- Failure modes in public issues: not found. `[unverified]`

## 8. Cloudflare Browser Run (formerly Browser Rendering)

- Rename: "Browser Rendering" to "Browser Run" in 2026 (changelog 2026-04-15 rename). `[read-docs]` https://developers.cloudflare.com/browser-run/changelog/
- Backing: runs on Cloudflare Containers (blog). "Once we assign a browser to a user, it's exclusively theirs. Browsers are not shared resources." Acquisition is a transactional D1 query. Regional pools of pre-warmed Durable-Object-backed containers. Container state updates every 5 s, batched through Queues, 100-row batches, P95 batch write 0.1 ms. `[blog]` https://blog.cloudflare.com/browser-run-containers/
- Containers docs: "Each container instance runs in a microVM with its own kernel and network." So the isolation unit per browser is a microVM. This joins two separate documents. `[read-docs]` https://developers.cloudflare.com/containers/platform-details/architecture/
- 2026 changes: concurrency 30 to 120 per account (2026-04-15) then 200 (2026-08-20); new browsers 30 per minute to 1 per second to 3 per second; Quick Actions 3 req/s to 10 (Mar 4) to 30 (Aug 20). Chrome 152 default (Oct 30). New: CDP endpoint (Apr 10), Live View, Human in the Loop, Session Recordings, WebMCP, `/crawl` (beta, Mar 10). `[read-docs]` https://developers.cloudflare.com/browser-run/changelog/ ; https://developers.cloudflare.com/changelog/post/2026-08-20-limits-increase/
- Current limits (Paid): 200 concurrent browsers, 3 new per second, 60 s inactivity timeout, `keep_alive` up to 20 min, no fixed max lifetime. Sessions also close at releases. Free: 3 concurrent, 10 min/day, 1 new per 20 s. `[read-docs]` https://developers.cloudflare.com/browser-run/limits/
- Pricing page: 10 h/month then $0.09/h; 10 concurrent included then $2.00 per extra, averaged monthly from daily peak. The pricing page still says 10 included while limits say 200 allowed. The two are consistent only if overage applies above 10. `[read-docs]` https://developers.cloudflare.com/browser-run/pricing/
- Leak guard in docs: sessions left open after your code ends still use browser time and concurrency. Close reasons such as `BrowserIdle` are listed. `[read-docs]` limits FAQ.
- Failure modes: none found as public issues. `@cloudflare/puppeteer` and `@cloudflare/playwright` repos exist; release notes show protocol changes (v1.1.0 replaced a chunked protocol with plain CDP). `[read-docs]` changelog.

## 9. Anchor, Hyperbrowser, Airtop, Bright Data, Zyte, Rebrowser

- Anchor Browser: "Anchor Chromium", a Chromium fork; one dedicated ephemeral VM per session (vendor security pages). Concurrency 5 / 25 / 50 / 200 / 500+. Price is credit based, task credits 0.1 per completed task. Mac sessions "GA". `[read-docs]` https://anchorbrowser.io/pricing ; https://docs.anchorbrowser.io/security. Independent data: ScrapeOps-style data not available; a Steel-published sample shows 97.34% reliability (133 failures) (COMPETITOR, via search) `[unverified]`.
- Hyperbrowser: managed only. Claims 10,000+ concurrent sessions, pre-warmed containers. Pricing: $0.10/h; Startup $30 (25 concurrent), Scale $100 (100 concurrent); sandboxes $0.045 per vCPU-hour and $0.015 per GiB-hour. `[read-docs]` https://www.hyperbrowser.ai/pricing . Isolation detail: none published (marketing blog only).
- Airtop: its pricing site was down on 2026-12-28 (Vercel `DEPLOYMENT_NOT_FOUND` on `airtop.ai/pricing` and `agents.airtop.ai/pricing`). Aggregator figures conflict. `[unverified]`
- Bright Data Browser API: "Starts from $5/GB" on the pricing page text I fetched; aggregators say $8-8.40/GB and an Aug 2026 move to a slider model. `[read-docs]` https://brightdata.com/pricing/scraping-browser ; `[unverified]` for the rest.
- Zyte API: pay-as-you-go browser-rendered $1.01 to $16.08 per 1,000 responses, tiers down to $0.48+. `[read-docs]` https://www.zyte.com/pricing/
- Rebrowser: patched Playwright/Puppeteer packages (MIT). No cloud browser product found. One independent bench (31 Cloudflare-class targets, May 2026) found `rebrowser-playwright` identical to vanilla Playwright (24 OK, 5 blocked); its bundled Chromium 136 is 12 versions old; last code commit Sep 2024. `[blog]` https://dev.to/ianlpaterson/anti-detect-browser-benchmark-2026-7-stealth-tools-31-cloudflare-targets-651-verdicts-4361
- Browser Use cloud (Firecracker per session) is in `06-sandbox-options.md`. Not repeated.
- AWS Lambda MicroVMs (new in 2026): Firecracker-based, memory and disk state kept up to 8 hours, suspend when idle, resume on demand, dedicated URL per microVM. A general sandbox, not a browser product. `[read-docs]` https://aws.amazon.com/lambda/lambda-microvms/

## 10. Camoufox

- Firefox fork with C++-level fingerprint spoofing, Playwright API through Juggler. MPL-2.0. 15,270 stars, 1,377 forks. `[read-docs]` GitHub API; ZenRows description.
- Maintainer history: 2026-01-10 daijro announced he "decided to step down as primary maintainer". The project moves to "the team at Clover Labs". `[read-docs]` GitHub discussion #452 https://github.com/daijro/camoufox/discussions/452 . The repo now redirects to `daijro/camoucat`. ZenRows says there was a "one-year maintenance gap". `[blog]`
- Releases: all current builds are pre-releases. v159.0-beta.54 on 2026-12-28; beta.46 to 49 in Dec 13-15; v152.0.4-beta.28 on 2026-07-19 with the note "may not be suitable for a production environment". Issue #596 (2026-04-28, closed) "Stable release?". `[read-docs]` GitHub API releases. Cadence: several per week.
- Contributors: JWriter20 475, daijro 418, heydryft 122. The top committer is not the founder. `[read-docs]` GitHub API.
- Detection, independent: 7 tools x 31 targets, May 2026, one Mac Studio residential IP, headed mode. Camoufox (Firefox 135 beta.24) 25 OK, tied with Patchright. nodriver was the only zero-blocked tool (28 OK). Camoufox alone failed dev.to (Firefox TLS shape). `[blog]` INDEPENDENT (single author) https://dev.to/ianlpaterson/anti-detect-browser-benchmark-2026-7-stealth-tools-31-cloudflare-targets-651-verdicts-4361
- Vendor-ish: ZenRows (sells a scraping API) ran 100 iterations each on the Antibot Challenge page: Camoufox 88.58% success, 42.49 s per bypass (slowest); Byparr (Camoufox-based) 92.16%; FlareSolverr 90.38%, 15.21 s. Page updated 2026-12-17. `[blog]` https://www.zenrows.com/blog/top-stealth-browser-tools
- ScrapeOps (30-day window to Dec 2): "Camofox" (a different project) 44.5% success, 480 MB per browser, 5.12 s. I did not confirm that "Camofox" equals `daijro/camoufox`. `[unverified]`

## 11. Chrome: `chrome-headless-shell` and new headless

- Old headless was removed from the Chrome binary in Chrome 132 (`--headless=old` prints an error). `--headless` is the new mode. The old behaviour lives on as the standalone `chrome-headless-shell`. Chrome advises migrating to either. `[read-docs]` https://developer.chrome.com/blog/removing-headless-old-from-chrome (via search summary; I did not open the page).
- Playwright ships `chromium-headless-shell` and uses it by default in headless runs. Differences it names: plugins, screenshots, PDF viewer, extensions. `[read-docs]` https://github.com/microsoft/playwright/issues/33566
- CPU: Bright Data measured Puppeteer 25's default (new headless, full browser) at 1.6x-2.1x the CPU time of the headless shell on macOS. INDEPENDENT-ish. https://brightdata.com/blog/comparison/lightpanda-vs-playwright-and-headless-chrome
- Memory facts from the Lightpanda tests: full Chrome idle 382-388 MB PSS, 77-87 processes at 25 workers (CFG); Debian Chromium 154 full idle 401 MB, 16 processes (Pawel); headless shell 16 pages: 559 MB sequential, 1,042 MB at 8 concurrent (Bright Data, ARM Linux container).
- Launch to open CDP port: Chrome 169-266 ms (CFG), 173-178 ms (CFG Moli test), 412 ms server start on RPi 5 (Pawel). Browser Use measured about 545 ms p50 for Chromium start after VM resume (see 06).
- `chromedp/headless-shell` image: Chrome 160.0.8195.45, 236 MB compressed amd64, updated 2026-12-27. `[read-docs]` Docker Hub API https://hub.docker.com/r/chromedp/headless-shell

## 12. Playwright MCP and Chrome DevTools MCP: browser lifetime

### 12.1 Playwright MCP (`microsoft/playwright-mcp`, Apache-2.0, 41,578 stars)

- Default is a persistent profile in a temp or home dir. One browser instance per profile at a time. Parallel clients "will conflict" unless started with `--isolated` or a distinct `--user-data-dir`. `[read-source]` README 473-496.
- `--isolated` keeps the profile in memory; closing the browser loses state.
- `--idle-timeout`: closes the browser after N ms without a tool call; next call relaunches. Default one hour for headless, never for headed, 0 disables. `[read-source]` README line 433.
- `--shared-browser-context` reuses one context across HTTP clients. `--cdp-endpoint` and `--extension` attach to an existing browser. `--close-tabs-on-disconnect` exists only for extension mode. `[read-source]` README.
- I found no setting that kills Chrome when the parent process is SIGKILLed.

### 12.2 Chrome DevTools MCP (`ChromeDevTools/chrome-devtools-mcp`, BSD-3-Clause, 64,887 stars)

- `BrowserManager` launches Chrome through Puppeteer with `handleSIGINT/SIGTERM/SIGHUP: false`. Reason in code: "The entry points own signal handling and call close()... Puppeteer's handlers would SIGKILL Chrome synchronously on the same signal and win the race." `[read-source]` `src/BrowserManager.ts` 450-480.
- A second launch on the same `userDataDir` fails with "The browser is already running... Use --isolated". A `disconnected` event evicts the handle. Isolated named contexts are tracked in `McpContext` and not auto-closed on reset. `[read-source]` `BrowserManager.ts` 380-500; `McpContext.ts` 213-216, 479-482.
- Orphans: reports are mostly in Claude Code, not in these repos. anthropics/claude-code #27707 (2026-02-22, closed) "Orphaned MCP server processes persist after session exit" lists 8-10 leftover processes per chrome-devtools-mcp session. #26658 (2026-02-18, closed) "MCP server processes are never cleaned up when sessions end". `[issue]` https://github.com/anthropics/claude-code/issues/27707 ; /26658 (titles read by API; bodies via search summaries `[unverified]`).
- The daemon mode docs say SIGTERM, SIGINT, SIGHUP trigger cleanup (secondary summary). `[unverified]`
- So: both servers shut Chrome on signals or idle, not on a hard parent kill. This matches the gap in `06-sandbox-options.md` section 5.

## 13. Docker images (size is compressed registry size, 2026-12-28)

| Image | Size | Init / user / shm | Notes |
|---|---|---|---|
| `mcr.microsoft.com/playwright:v1.66.1-noble` | ~998 MB amd64 (7 layers) | Docs (see 06): root by default; use `--init`, `--ipc=host`; non-root plus seccomp for untrusted pages | Ships three browsers. `[read-docs]` registry API |
| `ghcr.io/browserless/chromium:latest` | ~1,066 MB amd64 | `dumb-init`, `blessuser` uid 999, `--shm-size=2g` in README, Chrome sandbox opt-in (`CHROME_SANDBOX`) | `[read-source]` Dockerfile |
| `browserless/chrome` (Docker Hub, v1) | ~1.2 GB | Last pushed 2024-02-16 | Stale. 177 M pulls. `[read-docs]` Docker Hub API |
| `zenika/alpine-chrome:124` | ~281 MB | Alpine; tag `latest` = 124, pushed 2026-09-03 | Chrome 124 in Sep 2026 is old. Repo last push 2025-11-15, 2,139 stars. `[read-docs]` |
| `chromedp/headless-shell:latest` | ~236 MB | Chrome 160.0.8195.45 | Updated daily |
| `lightpanda/browser:nightly-musl` | ~31 MB | tini, uid 1000 | glibc variant 32 MB `[read-source]` Dockerfile |
| `h4ckf0r0day/obscura:0.3.0` | ~101 MB | distroless, uid 65532, no shell | `[read-source]` README |
| `ghcr.io/cloudflare/kitesurf:latest` | not measured | bundles workerd 2026-11-23 | README says ~350 MiB idle, ~550 MiB after pages (via Pawel) |

## 14. "Beats X at Y" check across vendors

| Claim | Vendor | Independent evidence? |
|---|---|---|
| Per-session VM beats container for security | Browserbase, Anchor, Kernel | NO independent test. Only vendor arguments. A VM adds a kernel boundary; this is a general property, not measured here. |
| Unikernel cold start under 20 ms | Kernel | NO. VENDOR doc; page heading says "sub-millisecond". |
| Browserless is fastest on navigation | Browserless | NO. COMPETITOR benchmark, 10 runs on `example.com`, numbers only in images. |
| Anchor Browser is 12x faster, 80x fewer tokens | Anchor | NO. Marketing page. |
| Browserbase runs hundreds of browsers in parallel | Browserbase | Plan tables say 100 to 250+. No independent test. |
| Cloudflare Containers browsers are faster and more scalable than shared BISO | Cloudflare | NO independent test. VENDOR blog only. |
| Kitesurf beats Chrome on CPU/memory | Cloudflare | PARTLY. Local test: memory not lower per page (+520 vs +567 MB). On Workers: only Cloudflare numbers. |
| Camoufox bypasses anti-bot | Camoufox | PARTLY. 25 of 31 (independent, one author); 88.58% (ZenRows vendor). Beaten by nodriver in the first. |
| Steel is production infra | Steel | Weak. Code holds one active session per container; releases are "beta". |
| Lightpanda lighter than Chrome | Lightpanda | YES (section 2.8). |
| Lightpanda 9x faster | Lightpanda | PARTLY. |

## 15. Facts that bear on a pool (no design)

- Vendor pools differ on the unit of isolation: process (Browserless), container (Steel, Hyperbrowser), microVM (Cloudflare, Browserbase, Anchor), unikernel (Kernel), thread (Lightpanda, Moli), isolate (Kitesurf).
- Only Kernel documents a pool object with a create rate separate from concurrency, and fixed memory classes.
- Only Browserless documents queue length, per-request health check, per-session TMPDIR and an orphan dir sweeper in code I could read.
- Every hosted vendor charges per browser hour or per concurrent slot, and bills idle holds. Cloudflare counts a session still open after your code ends.
- Lightpanda: one panic ends the process. A pool that uses it needs a supervisor, a per-process connection cap (default 16), and a memory watcher outside the browser.

## Gaps / not found

- No independent re-run of the 933-page Amiibo crawl (the vendor suite). The December 2026 independent runs use other workloads.
- The "Doccraft" and "GEO Community" Lightpanda tests are cited only by Pawel Miech. I could not find them.
- Obscura's earlier benchmark post by Pawel Miech (31x start, 2.4x slower on real sites) not opened.
- Lightpanda crash issues: GitHub search was rate limited, so the list uses the open-issue REST list (86 open). Closed crash issues are under-sampled.
- Browserbase, Anchor, Hyperbrowser, Airtop: no isolation runtime named in docs I could read; no start-latency numbers in text. Airtop pricing site was down.
- Anchor and Hyperbrowser credit prices per hour not captured.
- Kernel and Browserbase failure-mode issues: no public tracker found.
- Steel cloud isolation: not documented. OSS repo has no cgroup limit.
- Chrome blog on `--headless=old` removal: read only through a search summary.
- No independent TLS or JA3/JA4 test of Lightpanda, Obscura, Moli, or Kitesurf. Kitesurf says it cannot do "real TLS fingerprints".
- Ladybird headless: no official doc fetched. Servo: no headless pool data.
- Camoufox repo rename to `camoucat`: GitHub redirects; I did not read the new homepage. The AGI Hunt claim that both maintainer accounts vanished (Nov 2026) is contradicted by the live API and I treat it as false.
- Lightpanda funding amount for 2025 pre-seed: not stated by the company. The "$4.5M" figure is unconfirmed.
- Blood Browser appears in only one third-party chart (Obscura README). No independent run.


---

# Part C. Sandboxes as a service


Date of research: 2026-12-28. Method: WebSearch (about 35 queries), curl of primary docs, shallow git clones, `gh` issue reads.
Source ids like (S12) point to the source list at the end. Tags: [read-source] [read-docs] [issue] [blog] [paper] [unverified].
"Vendor" = the seller measured or claimed it. "Independent" = a third party measured it. Nothing was run or built.
Scope: this section adds to `06-sandbox-options.md` section 3, 3.1, 6, 8, 9. It does not repeat them.

## 1. Corrections to 06-sandbox-options.md (stale or missed)

| 06 says | Now | Tag, source |
|---|---|---|
| 3.1 Vercel: "plan limits differ between sources" | Default timeout 5 min. Max session: Hobby 45 min, Pro 24 h, Enterprise 24 h. Limit is per session, not per sandbox. Persistent sandboxes are the default; stop saves a filesystem snapshot. | [read-docs] (S12, S14) |
| 3.1 Vercel: "milliseconds" startup, no figure | Still no vendor figure in docs. Independent: 0.67 s burst TTI, 0.85 s single, 1.85 s create / 3.3 s resume (see section 7). | [read-docs] (S12); [blog] (S59, S60, S61) |
| 3.1 E2B: "n/p from E2B"; 28 ms restore from a blog | Confirmed: E2B docs and repo give no latency number. "About 150 ms" appears only in third-party articles. Independent TTI: 0.5 to 1.6 s. | [read-docs] (S1, S4); [blog] (S57, S60, S61) |
| 3.1 E2B: source `e2b-dev/infra` ARCHITECTURE.md | Repo was renamed `e2b-dev/runtime`. Terraform + Nomad + Consul self-host was retired in Sept 2026. Self-host is now "E2B Embed": one orchestrator node, Apache-2.0. Multi-node is "run the runtime yourself". Fly's pricing article still says "Terraform on GCP and AWS in beta": stale. | [read-source] (S8); [blog] (S51 stale claim) |
| 3.1 Cloudflare Browser Run: "post names no VM or container boundary" | Containers docs now say: each container instance runs in a microVM with its own kernel; your image runs as a Linux container inside the VM. | [read-docs] (S27) |
| 3 gVisor row: "systrap default since 2023", no incident | Dec 2026: four chained bugs (three in systrap, one in DirectFS) give host root in the default config. Affected: release-20261019.0 to 20261109.0; systrap fixes in release-20261130.0. gVisor is being donated to CNCF; Modal, Ant Group and Tines join as maintainers. | [blog] (S44 Corgea write-up of Xint research; no CVE assigned); [blog] (S45 Modal) |
| 3 Firecracker row: spec numbers only | Current release v1.19.0 (2026-12-17). v1.18 added a Nitro Sandbox backend. v1.19 added VFIO passthrough, PCIe hotplug, `SharedMemfd` memory backend (developer preview), `drive_overrides` on snapshot load. Unreleased: nested virtualization off by default. | [read-source] (S40) |
| 3 Kata row: one run, 4 s extra, "3.x" | Kata 4.0.0 shipped July 2026. Rust runtime-rs is now default. Hypervisors in runtime-rs: QEMU, Cloud Hypervisor, Dragonball (default built-in). Go runtime deprecated, removal not before 5.0 (forecast Q1 2028). No startup numbers in the release page. | [read-docs] (S47) |
| 8 table: microVM "macOS: No (no KVM)" | Docker Sandboxes (`sbx`) run a microVM per agent on macOS via its own VMM on Hypervisor.framework. Apple `container` 1.0 (June 2026) runs one lightweight VM per container on macOS 26. microsandbox runs microVMs on Linux, macOS, Windows. | [read-docs] (S53); [read-source] (S54, S55) |
| (missing) | Daytona went closed source (June 2026); Runloop is winding down; Blaxel was bought by Baseten; Koyeb joined Mistral; CodeSandbox SDK is legacy at Together. | [read-source] (S18), [read-docs] (S36, S39, S35), [blog] (S38) |
| (missing) | Vercel Sandbox, Cloudflare Sandboxes and Containers, Railway Sandboxes, Sprites 2.0 all reached GA in 2026. | [read-docs] (S12, S27, S33, S29) |

## 2. Service table A: isolation, openness, maturity

| Service | Isolation (as stated) | Open source / licence | Self-host | Status Dec 2026 |
|---|---|---|---|---|
| E2B | Firecracker microVM per sandbox; templates are VM snapshots resumed on start; memory lazy-loaded by userfaultfd | Runtime: Apache-2.0 (`e2b-dev/runtime`, 1,998 stars). SDKs: Apache-2.0 | E2B Embed, one node, Docker Compose / Terraform / K8s. BYOC is not self-host | Mature. 3B+ sandboxes started (vendor claim) [read-docs] (S2, S8) |
| Vercel Sandbox | Firecracker microVM, own kernel; arm64 and amd64 | SDK/CLI: Apache-2.0 (`vercel/sandbox`). Backend closed | No | GA; persistent by default (S12, S13, S17) |
| Daytona | Default: Linux containers. Also "VM sandboxes" (Linux VM, Windows), GPU, macOS. VMM for VM sandboxes not named in docs. Third party says Kata, gVisor, Sysbox as options | Repo frozen at v0.190.0, AGPL-3.0, archived. Core moved to private code in June 2026. Fork: Nightona (v0.190.0 only) | Control plane is no longer self-hostable. BYO compute only, tied to Daytona control plane [blog] | Open-source claim is stale. Docs now show v0.255 and "Daytona v2" [read-docs] (S18, S19, S22) |
| Modal | gVisor, or microVM (`runtime="vm"`, KVM, own kernel). GPU sandboxes: gVisor only | SDKs Apache-2.0. Platform closed | No | Mature. "40M+ gVisor containers a day" (vendor) (S24, S25, S26) |
| Cloudflare Sandbox SDK / Containers | microVM with own kernel; Linux container inside; one Durable Object controls one container | SDK `cloudflare/sandbox-sdk`: Apache-2.0 in `packages/sandbox/LICENSE` (GitHub shows NOASSERTION) | No | GA 2026-04-13. SDK 1.0 on 2026-09-30. Snapshots: public beta (S27) |
| Fly Machines | Firecracker (suspend uses Firecracker snapshots) | flyctl OSS; platform closed | No | Mature [read-docs] (S34) |
| Fly Sprites | "Hardware-isolated" VM; VMM not named in the pages I read | SDKs Apache-2.0 (`sprites-go`); platform closed | No | Sprites 2.0 GA 2026-12-15. Region: Virginia only (S33) |
| Railway Sandboxes | "Isolated, ephemeral Linux VM"; VMM not named | TS SDK open source (`railway-ts-sdk`) | No | GA Sept 2026 on all plans (S29) |
| Blaxel | Firecracker microVM (vendor) | Closed | No | Acquired by Baseten 2026-09-10; "keeps running separately for now" (S30) |
| Freestyle | Full Linux VMs; VMM not named in pages read [unverified] | Closed (Adorable app is OSS) | No (BYO "Metal" is a product) | Hatchet and Runloop transition guides name it (S31) |
| Morph Cloud | "Infinibranch" VMs; VMM not named [unverified] | Closed | No | Docs say snapshot/branch/restore "under 250 ms" (vendor) (S32) |
| Together Code Sandbox (ex CodeSandbox SDK) | microVM per CodeSandbox history; new SDK needs sales to enable | Closed | No | Legacy SDK deprecated; new `together-sandbox` gated [read-docs] (S35) |
| Runloop | n/a | Closed | No | "Winding down." Support ended 2026-11-13 23:59 PT [read-docs] (S36) |
| Northflank | microVMs and gVisor on every plan; Kata + Cloud Hypervisor per its own comparison pages | Closed | BYOC (your VPC) | Mature (S37) |
| Koyeb Sandboxes | microVM (vendor); public preview since Nov 2025 | Closed | No | Koyeb joined Mistral AI (deal signed 2026-02-17) [blog] (S38) |
| Docker Sandboxes (`sbx`) | microVM per agent; own VMM (Hypervisor.framework, Windows Hypervisor Platform, KVM) | CLI proprietary; free local use | Local only; cloud via Docker | v0.57.0 on 2026-12-16 [read-docs]/[blog] (S53) |
| OpenSandbox (Alibaba, now AAIF project) | Containers; Kata/PeerPods; "Fast Sandbox": Firecracker + OverlayBD on K8s | Apache-2.0, 18.6k stars | Yes (Docker, K8s) | Active (S56) |
| agent-sandbox (kubernetes-sigs) | Delegates to gVisor or Kata via RuntimeClass | Apache-2.0, 5k stars | Yes (K8s CRD) | Controller v1.0.0 [read-source] (S57) |
| microsandbox | libkrun-style microVMs, embeddable, no daemon | Apache-2.0, 9.6k stars | Yes (Linux, macOS, Windows) | Cloud product announced [read-source] (S58) |
| Windmill sandboxes | nsjail (not a VM); PID-namespace mode as lighter option | AGPL core [unverified] | Yes | Docs only (S52) |

## 3. Service table B: startup, snapshot, fork, pause

Vendor figures are marked V. Independent figures are marked I. All independent runs are one client, one region, and mixed definitions (see section 7).

| Service | Vendor startup claim | Independent numbers | Snapshot / restore / fork |
|---|---|---|---|
| E2B | none in docs | I: 0.756 s median N=10 (S59); 1.61 s burst N=100 (S61); 0.72 s create, 0.66 s resume (S60) | Pause saves memory + disk. `createSnapshot`, `fork(count=N)` (one snapshot, many forks; original is paused briefly and streams drop). Filesystem-only mode reboots on resume. Auto-resume on SDK call or HTTP. `/dev/shm` is copied to forks (S59) (S4, S5) |
| Vercel | none | I: 0.85 s (S59); 0.67 s burst (S61); 1.85 s create / 3.33 s resume (S60) | Filesystem only. Auto-snapshot on stop. `Sandbox.fork`. Processes do not survive. Expire 30 days after last use (configurable); ephemeral sandboxes removed after 14 days idle (S14, S15) |
| Daytona | "under 90 ms from code to execution" (README, V) | I: 1.43 s (S59); 0.27 s but 37% success in burst (S61); 0.74 s create / 1.25 s resume (S60) | Container: archive state. VM sandboxes: pause (memory + disk), fork, snapshot-from-sandbox. VM sandboxes only from existing VM snapshots (S19) |
| Modal | none | I: 1.28 s (S59); 0.88 s burst (S61); 2.4 s (S60) | Filesystem snapshots, directory snapshots, memory snapshots (alpha). Memory snapshot: kills the sandbox, expires in 7 days, same instance type only, TCP closed, no GPU. On gVisor restore kills `exec` processes (S24) |
| Cloudflare | Containers cold start "often 1 to 3 s" (docs). Blog: clone + `npm install` boot 30 s, restore from backup 2 s (V) | I: 5.06 s burst median (S61) | Snapshots: public beta; max 20 GB, 30-day TTL, refreshed on restore. Backup/restore of directories to R2 exists now. Memory not captured yet (S27) |
| Fly Machines | suspend resume "a few hundred ms"; cold "2+ s" (V) | none found | Suspend = Firecracker snapshot incl. memory. Snapshot dropped on deploy; "not guaranteed to persist" (S34) |
| Fly Sprites | "restores are 2x faster than 1.0" (V) | I: create 398 ms, checkpoint 1.13 s, restore 227 ms (S59) | Checkpoint = filesystem. Fork a checkpoint (up to 10,000 live forks, depth 8). Idle default 30 s then suspend (memory saved) if RAM <= 16 GB (S33) |
| Railway | "ready in seconds" (V) | none found | Checkpoint = disk. Fork = disk copy, fresh boot, no memory (S29) |
| Blaxel | resume "25 ms" with memory (V) | I: 1.01 s (S59); 2.8 s create / 1.9 s wake (S60) | Standby saves memory + filesystem (S30) |
| Freestyle | fork running VM "<50 ms" and resume "<100 ms" (V) | none found | Fork running VM; pause keeps memory (S31) |
| Morph | snapshot/branch/restore "<250 ms" (V) | none found | Infinibranch snapshots and branches (S32) |
| Together/CodeSandbox | 0.5 s from snapshot, 2.7 s cold p95 (2025 blog, V); docs now say ~3 s | none found | Docker-image snapshots; memory snapshot in legacy SDK [blog] (S35) |
| Runloop | n/a | I: 2.7 s (S59); 0.89 s burst, p95 3.27 s (S61) | Gone |
| OpenSandbox Fast Sandbox | create 65.3 ms P50 serial, 70.9 ms at 16 concurrent, `t_api_ack` (V) | none found | Memory + disk pause/resume (S56) |
| GKE Agent Sandbox | warm pool allocation: 90% within 200 ms; 300 sandboxes/s per cluster (V) | none found | Pod snapshots need gVisor, not microVMs (S62) |
| Sandman (Amazon, paper) | n/a | [paper] 2.0 ms median no-op command; 10,000-burst: half usable at 116 s, all at 308 s | Daemon in unmodified task images (S63) |

Firecracker facts that bound every microVM service above (S40):
- Restoring one snapshot more than once is "insecure" without a uniqueness mechanism (VMGenID, entropy). [read-source]
- Diff snapshots are still developer preview. Snapshot restore is slow on cgroup v1. [read-source]
- Open issues: #6464 vsock handshake hang after restore; #6265 vCPU pause timeout leaves pause/resume/snapshot broken; #6319 VMGenID notification panic on restore. [issue]

## 4. Service table C: limits and max session

| Service | Max single session | Concurrency | Create rate | Max size | Source |
|---|---|---|---|---|---|
| E2B Hobby / Pro | 1 h / 24 h (resets on pause+resume). Default timeout 5 min | 10 / 100 (up to 1,100 with add-ons) | 1/s / 5/s | 8 vCPU 8 GiB / 8 to 32 vCPU on request | [read-docs] (S1) |
| Vercel Hobby / Pro | 45 min / 24 h. Default 5 min | 10 / 10,000 | vCPU allocation 40 / 5,000 per min, ramps from 150 | 4 vCPU 8 GB / 8 vCPU 16 GB (Ent 32 / 64) | [read-docs] (S12) |
| Daytona | "unlimited persistence" (README) | Org pool by tier; Tier 1 = 10 vCPU / 10 GiB / 30 GiB (Fly article) | 300 to 600 per min by tier | per tier | [read-docs] (S19), [blog] (S51) |
| Modal | `timeout` up to 24 h. Persistent sandboxes: session max 24 h, life unbounded | 10,000 (Team); 100,000+ (Enterprise) | 25/s Starter, 500/s Team | see S24 | [read-docs] (S24) |
| Cloudflare | no hard cap; `sleepAfter` / `setInactivityTimeout` | account: 15,000 vCPU, 60 TiB memory concurrent (default, raisable) | n/p | instance types lite (1/16 vCPU, 256 MiB) to standard-4 (4 vCPU, 12 GiB) | [read-docs] (S27) |
| Sprites | no limit; sleeps after idle | Developer 100 running; Team 2,500 | 10 / 80 / 250 per min (Free/Dev/Team) | 16 vCPU, 32 GB | [read-docs] (S33) |
| Railway | idle timeout (5 min free, 30 min paid, up to 30 days or never) | 10 / 50 / 100 per environment | n/p | 2 / 8 / 24 vCPU | [read-docs] (S29) |
| Blaxel | "seconds to multiple days" | 10 / 50 / 200 ... 100,000+ by tier | n/p | 256 GB custom | [read-docs] (S30) |
| Freestyle | n/p | 10 / 40 / 400 | n/p | 4 / 8 / 32 vCPU | [read-docs] (S31) |

## 5. Pricing normalized (my arithmetic from published rates)

Rates divided to per second. "Active" = billed for CPU actually used. "Reserved" = billed for what you ask for.

| Service | $ per vCPU-second | $ per GiB-second | CPU basis | Free tier / plan | Source |
|---|---|---|---|---|---|
| E2B | 0.000014 | 0.0000045 | Reserved | $100 one time; Pro $150/month for limits | [read-docs] (S2, S1) |
| Daytona | 0.000014 | 0.0000045 (+ disk $0.000108/GiB-h after 5 GiB) | Reserved; stopped = disk only; paused VM = disk only | $200 credit | [read-docs] (S20, S19) |
| Vercel | 0.0000356 ($0.128/h) | 0.0000059 ($0.0212/GB-h) | Active CPU; memory provisioned, 1-min minimum | Hobby: 5 CPU-h, 420 GB-h, 5,000 creations. Pro: $20 credit. $0.60 per 1M creations | [read-docs] (S12) |
| Modal | about 0.0000197 per vCPU (list $0.0000393 per core; core = 2 vCPU) | about 0.0000067 | `max(request, actual)` | Starter $30/month credit (Fly article) | [read-docs] (S24, S51) |
| Cloudflare | 0.000020 | 0.0000025 (provisioned) | Active CPU | $5 Workers Paid includes 375 vCPU-min, 25 GiB-h | [read-docs] (S27) |
| Sprites | 0.0000107 ($0.0385/CPU-h) | 0.0000061 | Used (`cpu.stat`) | Free: $5/month after card. Storage hot $0.50/GiB-month, cold $0.02 | [read-docs] (S33) |
| Railway | 0.0000154 | 0.0000077 | Active | Included plan credit | [read-docs] (S29) |
| Freestyle | 0.0000112 | 0.0000036 | n/p | 200 vCPU-h, 400 GiB-h free per month | [read-docs] (S31) |
| Northflank | 0.0000046 ($0.01667/h) | 0.0000023 | Reserved | Free sandbox tier, $20/month of resources | [read-docs] (S37) |
| Blaxel | CPU bundled | 0.0000115 per GB RAM-second | n/p | up to $200 credit | [read-docs] (S30) |
| Fly Machines | shared-cpu-1x 256 MB = $2.19/month | n/a | Reserved while started | n/p | [read-docs] (S34) |
| Docker sbx | local: free | n/a | n/a | cloud: $50 credit | [blog] (S53) |

Cost of one 10 s job, 1 vCPU at 100% CPU, 1 GiB (my arithmetic, ignores minimums, startup, egress, storage):

| E2B / Daytona | Vercel | Modal | Cloudflare (standard-2: 6 GiB billed) | Sprites | Railway | Freestyle | Northflank | Blaxel |
|---|---|---|---|---|---|---|---|---|
| $0.000185 | $0.000415 | $0.00026 | $0.00035 | $0.000168 | $0.000231 | $0.000148 | $0.000069 | $0.000115 |

Notes:
- At 10% CPU, active-CPU models (Vercel, Cloudflare, Sprites, Modal, Railway) fall far below reserved models. A job that waits on a network call favours them. [read-docs] (S12 example table uses 10%)
- Vercel counts every `Sandbox.create()` ($0.60 per million) and bills memory for idle time. [read-docs] (S12)
- Snapshot storage: Vercel $0.08/GB-month; Blaxel $0.20/GB-month; Sprites cold $0.02/GiB-month. E2B paused-sandbox storage price: not found.
- Runloop's last public rates ($0.108/CPU-h) are history. [blog] (S36)

## 6. API shape and SDK languages

| Service | create | exec / stream | files | ports | PTY | snapshot / pause | SDK languages |
|---|---|---|---|---|---|---|---|
| E2B | `Sandbox.create` (Idempotency-Key header, SDK >= 2.60.0) | `commands.run`, `connect(pid)` reattach, keepalive ping every 50 s | read/write/watch, volumes, bucket mounts | public URL per port | yes | pause, snapshot, fork, auto-resume, lifecycle webhooks | JS, Python (CLI too) |
| Vercel | `create`, `getOrCreate(name)`, `get` | `runCommand`, detached | writeFiles, fs | up to 15 open ports | n/p | auto on stop, `snapshot()`, `fork` | TS, Python, CLI |
| Daytona | create from snapshot | `process.executeCommand`, sessions | fs API, LSP, git | preview URLs | yes | stop, archive, VM pause/fork | Python, TS, Ruby, Go, Java |
| Modal | `Sandbox.create` | `sb.exec` with `timeout` | files API | tunnels | n/p | 3 snapshot kinds | Python, JS, Go |
| Cloudflare | `getSandbox(env.Sandbox, id)`; SDK 1.0: own Durable Object | `exec`, streamed, signals, terminals | files, watch | preview URLs | yes | beta snapshots, backup/restore | TypeScript |
| Sprites | `PUT /v1/sprites/{name}` | `POST .../exec` (30 s default, 10 min max), SSH, shell | SSH, SCP, rsync | URL + services | console | checkpoint, restore, fork, keep-awake lease | JS, Go, Python, Elixir; REST; SSH |
| Railway | `Sandbox.create` | `exec` durable sessions, detach/reattach | Files API | up to 10 domains | SSH | checkpoint, fork, `heartbeat()` | TS, CLI, GraphQL |
| Hatchet Sandboxes | `hatchet.sandbox.create({id, provider})` | `exec` | files | n/p | n/p | `kill`, forks, snapshot per turn | TS (Python, Go, Ruby "coming") |
| OpenSandbox | lifecycle API | `execd` | yes | ingress gateway | n/p | snapshots, auto-pause | Python, Java/Kotlin, TS, C#, Go |

All rows [read-docs] from S1, S12, S19, S24, S27, S29, S33, S56, S45.

## 7. Independent benchmarks: method and who benefits

| Suite | Who / when | Method | Result | Who benefits / limits |
|---|---|---|---|---|
| ComputeSDK `sandbox-tti` (S61, S64) | ComputeSDK, burst run 2026-08-21 (reported by MarkTechPost; Bex post) | TTI = `create()` through first `node -v`. 100 sandboxes launched at once from a 4 vCPU host in N. Virginia. Image not stated. Sequential and staggered shapes were retired 2026-08-11. Score weights: median 0.60, p95 0.25, p99 0.15 | Daytona 0.27 s (37% success), Vercel 0.67, Modal 0.88, Runloop 0.89 (p95 3.27), E2B 1.61, Cloudflare 5.06 | ComputeSDK sells a Sandbox Router and sells sponsor tiers (logo, "advisory seat", "early access") [read-source]. Burst-only favours scheduler capacity over single-start latency |
| kodeine/sandboxes (S59) | One developer, 2026-04-17 | N=10, one laptop, one region, "first command returns bytes". Says: net out about 150 ms RTT | E2B 756 ms, Vercel 853, Blaxel 1,011, Modal 1,283, Daytona 1,426, Runloop 2,697; Sprites create 398 / restore 227 | MIT, reproducible. N=10 is not tail latency. Fork audit: E2B leaks `/dev/shm`, `/tmp`, env-as-file to forks; Modal/Vercel/Runloop do not |
| LogRocket (S60) | Article, rates April to June 2026 | Create, command, pause, resume. Author, region, N, date not stated | E2B 717/662 ms, Daytona 742/1,254, Vercel 1,852/3,333, Modal 2,437/2,347, Blaxel 2,824/1,924 | Single numbers, no variance. "Resume" differs per vendor. Promotes own product |
| Superagent Jan 2026 (S65) | superagent.sh; author and conflict not stated | Table of vendor-stated cold starts (E2B ~150 ms, Daytona ~90 ms) | Copies vendor claims | Not a measurement |
| getqpro (S66) | AI "operator", 2026-04-27 | Mostly cites Superagent and vendor docs; Vercel number is an estimate | Daytona 27 to 90 ms, Cloudflare <50 ms, E2B ~150 ms | Sells benchmarking and MCP work; secondary source |
| Sandman paper (S63) | Amazon authors, 2026-10-29 | K8s sandbox service; 10,000-request burst | 2.0 ms no-op median; all 10,000 in 308 s | [paper]; internal K8s system, not a public service |
| arXiv 2606.08433 (S67) | Andronchik and Lokhmakov, 2026-06-07 | Engine-level: attack surface, CVE history, patch cadence, fuzzing, five products | Downstream patch lag from 0 to over 471 days; no product has microVM + continuous public fuzzer | [paper]; abstract only read; no per-engine counts verified |

Takeaways:
- No source runs all providers under one definition. TTI, create, resume, and API-ack are four different things. [blog]
- Vendor numbers (Daytona 90 ms, Blaxel 25 ms, Freestyle 50 ms, OpenSandbox 65 ms) time a narrower step than "first command returns".
- A burst test can show a fast median with low success (Daytona 37%). Always record success rate.
- Both ComputeSDK (router product, sponsors) and Bex (sells self-hosting) have a commercial stake. [read-source] / [blog]

## 8. Outages and sharp edges (issue numbers)

| Service | Item | Tag, source |
|---|---|---|
| E2B | 2026-01-13: 44 min disruption, 23 min full outage. Cause: orchestrator deploy plus Nomad port preemption; control plane lost quorum. Running sandboxes malfunctioned; paused sandboxes safe | [blog] (S10) |
| E2B | 2026-06-24: 29 min full outage of API, provisioning, dashboard. IaC drift after a DB credential rotation; all API instances restarted at once | [blog] (S11) |
| E2B | Issue #3897 (infra): a pause whose snapshot save fails destroys the sandbox (files and memory lost) | [issue] |
| E2B | Issue #3899: pause answers OK before upload; orchestrator restart in that window loses the sandbox, still listed as `paused` (10 of 10 runs, Embed) | [issue] |
| E2B | Issue #3888: Embed can resume an older checkpoint after a pause timeout (silent rollback) | [issue] |
| E2B | Issue #3875: disk-pressure eviction can unlink pause diffs while upload runs. #3876: orphan cleanup can kill a newly resumed sandbox. #3803, #3878: idempotency and filesystem-only checkpoint need LaunchDarkly when self-hosted. #3880: E2B patches Firecracker (v1.17-0.4.0); patches public? | [issue] |
| E2B SDK | #2254 `sandbox exec` truncates piped stdout/stderr. #1031 process not killed on auto-pause (open since 2025-11). #1034 `AsyncCommandHandle.kill()` blocks | [issue] |
| Vercel | #363 (open): `runCommand` POST is retried on network error / 5xx with no idempotency key. A command can run twice | [issue] |
| Vercel | #546: resume of a stopped sandbox with expired snapshot hangs about 300 s; `withRetry` repeats it (up to 900 s). #518: `runCommand` without `detached` does not retry 429 | [issue] |
| Daytona | #5141: Linux VM sandboxes in eu-central-1 fail after a fixed 60 s; success fell from 74% to 0% on one day; bad runners stay in rotation | [issue] |
| Daytona | #5140: toolbox daemon killed by OOM/fork storm; `exec` returns bare 502; sandbox stays "started" for minutes with no reason. #5142: VM error-state resources not reclaimed. #5156: snapshot of DinD sandbox fails ENOSPC after reporting success. #5147: auth bypass on public sandboxes via odd port strings (2026-08) | [issue] |
| Modal | #3992: `exec(timeout=N)` kills only the direct process; children are orphaned and keep running (closed). #4128: stdio retry budget never resets on progress, so long streams die (closed 2026) | [issue] |
| Cloudflare | cloudflare/containers #277: `destroy()` does not cancel a pending start retry; instance comes up later and bills with no alarm. #264: constructor renews `sleepAfter`, so a call into an evicted object extends life. #265: first image layer over about 504 MiB fails to unpack (docs say otherwise) | [issue] |
| Firecracker | #6265 one pause timeout leaves vCPU replies out of sync, then pause/resume/snapshot fail for good; #6464 vsock handshake can hang after restore; #6319 VMGenID notification can panic the guest on restore | [issue] |
| gVisor | Dec 2026 four-bug chain, host root, default config (systrap + DirectFS) | [blog] (S44) |
| Cloud Hypervisor | v54.2 (15 Dec): host file exfiltration via guest QCOW2 metadata corruption; v55.0 (19 Nov) and v54.1: virtio-pmem use-after-free at shutdown | [read-docs] (S41) |
| Kata | CVE fix in 3.31.0; Aug 2026 disclosure lists up to 3.32.0 as affected | [unverified] (search summary) |

## 9. Runtimes (one paragraph each)

- Firecracker v1.19.0 (2026-12-17). Apache-2.0, 38.8k stars. Backends: KVM, and from v1.18 Nitro Sandboxes (`/dev/nitro_enclaves`, confidential mode default). Snapshot restore: file backend or userfaultfd; `SharedMemfd` hands guest memory to another process. Restore on cgroup v1 is slow. [read-source] (S40)
- Cloud Hypervisor v55.0 (Nov 2026). Restore modes `copyonwrite` (needs reflink filesystems) and `ondemand_no_background_fetch_pages`. Fixes in v54.2 for host file exfiltration. No licence file detected by GitHub (dual Apache-2.0/BSD historically [unverified]). Used by Kata (runtime-rs) and the Apple `containerization` Linux backend [read-docs/read-source] (S41, S47, S55). Northflank says it uses it [blog] (S37 comparison pages via search).
- gVisor. Release every 1 to 2 days (release-20261228.0 today). Donation to CNCF announced 2026-10/11. Modal: 8x on a PyTorch DataLoader benchmark through huge-page recycling; SQLite 2.7x via tmpfs. Tencent runs "millions of sandboxes daily" for agentic RL; 1.7% of test cases needed compatibility fixes; no startup numbers. Chrome compatibility: still no primary source found. [blog] (S45, S46)
- Kata 4.0.0 (2026-07-22). See section 1. Edera: Xen-based "zones"; KVM support added March 2026; paper co-authored by Edera staff reports +2.14% CPU time and +740 ms start versus Docker; Trail of Bits audit (Sept-Oct 2025). No independent benchmark. [paper] (S48)
- Lima: Linux VMs with file sharing and port forwarding, CNCF project, Apache-2.0, 22.7k stars. Not a sandbox API. [read-source] (S54)
- Apple `container` 1.0 (2026-06-09): one lightweight VM per container, Apple silicon only, macOS 26+, Apache-2.0, no Compose. Apple `containerization` Swift package: VM per container, "sub-second start"; also a Linux backend that runs Cloud Hypervisor + KVM, one subprocess per VM. [read-source] (S55)
- Docker `sbx`: Docker wrote a new VMM instead of using Firecracker, because Firecracker has no macOS or Windows support. Credentials injected outside the VM boundary. [blog] (S53)

## 10. Integration: how a job queue hands a job to a sandbox service

### 10.1 What the workflow engines do (verified)

| Engine | How it runs user or agent code | Sandbox-lifetime rule | Source |
|---|---|---|---|
| Vercel Workflow | Workflow function = loop. Each sandbox action = `'use step'`. Step calls `Sandbox.getOrCreate({name: runId})`; a retried step reattaches to the same sandbox. Loop stays outside the VM. | Shortest `timeout`, call `stop()`, `extendTimeout()` for long runs | [read-docs] (S16) |
| Temporal | Sandbox Orchestration Harness (Code Exchange samples, Go). Sandbox created when workflow first needs it, destroyed at workflow end. Exec/read/write are Activities with retries. Idle timeout suspends: Modal = snapshot + stop. | Workflow owns lifecycle; `defer sbx.Stop` | [blog] (S68) |
| Inngest | `step.sandbox.create()` (beta). Each call is a durable step; a retry reuses the sandbox. Isolation tech not named. You must destroy on success and in failure handler. Pause during approval; paused time not billed. | per-command timeout only | [read-docs] (S69) |
| Trigger.dev | Runs your code on its own workers, not a third-party sandbox. Suspend = CRIU checkpoint today; microVM compute (Firecracker VM snapshot) is private beta, region `us-east-1-next`, 1 GB disk cap. CRIU has trouble with headless browsers (co-founder interview). Runs have no max duration by default. Heartbeats automatic; stall = `TASK_RUN_STALLED_EXECUTING`. Apache-2.0. | `maxDuration` optional | [read-source] (S70); [blog] (S71) |
| Hatchet | "Sandboxes" (Labs preview). Durable task calls `hatchet.sandbox.create({id, provider})`. Providers: Daytona, E2B, Archil, Freestyle, Modal, Vercel. Sandbox gets a scoped "run token", never a tenant token. Self-host: K8s via "Brickie" (beta). | durable task `executionTimeout` (example 1 h) | [read-docs] (S72) |
| Restate | Virtual object per Modal sandbox (single writer). Every Modal call in `restate.run`. A `restart` handler snapshots, terminates, re-creates before Modal TTL, using a durable timer (30 min in example). | Journal + timers | [blog] (S73) |
| Windmill | nsjail on workers, optional agent workers without DB access. Persistent volumes with exclusive lease. No external sandbox provider named. | n/p | [read-docs] (S52) |
| Cloudflare Workflows | No documented Sandbox-inside-step pattern found. Workflows: 10,000 steps default (25,000 max); waiting instances do not count toward concurrency. SDK 1.0 puts the container under your own Durable Object. Preview docs: retry the whole unit (setup + exec), not a middle step. | n/p | [read-docs] (S27); search summary of preview errors doc |
| OpenAI Agents SDK | Manifest (workspace description) + snapshot/rehydrate; sandbox choice is a run option | n/p | [blog] (S74) |

### 10.2 Design questions with findings (inference marked)

1. Lease vs sandbox lifetime.
   - Every service has its own timeout that kills or pauses on expiry. E2B defaults to `kill` after 5 min; `onTimeout: 'pause'` is opt-in. [read-docs] (S3)
   - Explicit renew primitives exist: E2B `setTimeout`; Vercel `extendTimeout`; Railway `sandbox.heartbeat()`; Sprites keep-awake lease (max 1 h); Cloudflare `setInactivityTimeout`. [read-docs]
   - Inference [unverified]: set queue lease TTL shorter than sandbox timeout. Renew both from the worker's heartbeat. On lease loss, kill the sandbox, not only the job record.
2. Output streaming.
   - E2B streams survive about 1 h with 50 s pings and reattach by pid. Railway exec sessions are durable: detach, reattach from another process. Cloudflare `execHttp` cuts each stream at 16,000 bytes. [read-docs] (S3, S29, S27)
   - Inference: write job output to a file or object store in the sandbox and tail it. Do not rely on one stream. Modal #4128 and E2B #2254 show stream faults. [issue]
3. Idempotency when a sandbox dies.
   - Create: E2B `Idempotency-Key` header; keys are scoped to the team; "store it with the job" (docs). Self-host needs a LaunchDarkly flag (#3803). Vercel `getOrCreate(name)`. Hatchet `id`. Cloudflare: Durable Object id is the key. [read-docs]/[issue]
   - Exec: Vercel retries the exec POST with no key (#363). The reporter built a lock directory plus ledger inside the sandbox. [issue] This pattern (in-sandbox ledger) is the only exec-level idempotency I found.
   - Restate and Inngest: journal each sandbox call, so a replay returns the stored result. They do not cover "provider ran the command, result lost". Restate's author says this case is not discussed. [blog]
4. Orphans and cleanup. Modal #3992, Cloudflare #277, Daytona #5140/#5142 show timeout and destroy paths that leave processes, instances, or billing behind. Add a reaper that lists sandboxes by tag/metadata and kills those with no live lease. Metadata and labels exist on E2B, Modal (10 tags), Daytona (labels). [issue]/[read-docs]
5. Snapshot per job.
   - Filesystem snapshot: Vercel auto on stop ($0.08/GB-month, 30-day expiry). Modal exit snapshots (beta; failure loses state). Sprites/Railway checkpoints. [read-docs]
   - Memory snapshot: E2B (default pause), Blaxel, Freestyle, Daytona VM, Modal (alpha, kills sandbox). Memory snapshots keep `/dev/shm` and any secret in RAM (E2B fork audit). [blog] (S59)
   - Do not fork many workers from a snapshot that holds secrets or one-time tokens. Firecracker says reuse of one snapshot is insecure without uniqueness handling. [read-source] (S40)
6. Warm pools.
   - Vendor-supplied: E2B templates (a template is already a warm snapshot); Sprites golden checkpoint fork; Railway checkpoint then fork; GKE `SandboxWarmPool`; OpenSandbox warm client pools. [read-docs]
   - Do-it-yourself pattern with a queue: Modal publishes a pool example that stores warm sandbox references in a Modal Queue, checks readiness probes, and tracks TTL so a claim always has time left. [read-docs] (S24)
7. Quota and concurrency. Treat provider limits as a second queue. E2B returns 429 + `Retry-After` (SDK >= 2.49.1 retries); Sprites 429 + `Retry-After`; Vercel ramps allocation by vCPU per minute (starts 150/min on Pro). Modal creation 500/s on Team. Free or Hobby tiers allow only 10 concurrent on E2B, Vercel, Freestyle and Blaxel. See section 4. [read-docs]
8. Cost per job. Active-CPU services (Vercel, Cloudflare, Sprites, Modal) charge little while a job waits on IO; reserved services (E2B, Daytona, Northflank) charge full. Provision time still counts for memory on Vercel and Cloudflare. [read-docs] (section 5)
9. Secrets. Several services keep credentials outside the sandbox: E2B egress proxy secrets, Vercel `defineSandboxProxy`, Cloudflare outbound Worker handlers, Fly Connectors ("credentials never enter the computer"), OpenSandbox Credential Vault, Hatchet run tokens, Docker `sbx`. A pool should hand a job a scoped token, not a tenant key. [read-docs]

### 10.3 Pattern that repeats across the sources (inference)

- The job state and loop live outside the sandbox. The sandbox does one bounded task. (Vercel, Temporal, Restate all say this.) [read-docs]/[blog]
- Name or key the sandbox by job id. Reattach on retry instead of creating a new one.
- Snapshot before a planned restart (Restate) or on idle (Temporal harness, Modal "suspend").

## 11. Gaps / not found

- No primary latency figure from E2B, Vercel, Modal, Blaxel (docs). Only vendor marketing or third-party tests.
- Daytona VM sandbox VMM (Firecracker, Cloud Hypervisor, or own) not named in docs I read. Sprites, Railway, Freestyle, Morph VMMs also not named.
- Daytona sub-90 ms claim: only in the archived README. No evidence it applies to VM sandboxes.
- Morph and Together/`together-sandbox` current prices: not found. Koyeb Sandboxes docs: HTTP 403 on fetch; only search summaries.
- Fly Machines start/stop timing beyond "a few hundred ms resume, 2+ s cold": no independent measurement found.
- Hatchet, Inngest, Windmill: no source states sandbox maximum lifetime or cost.
- E2B paused-sandbox storage price: not found.
- Modal memory snapshot restore time: not found. Modal 24 h figure confirmed for `timeout`; gVisor vs VM cost difference not found.
- Cloudflare container cold-start independent figure beyond ComputeSDK 5.06 s: none. Cloudflare Workflows + Sandbox pattern: no primary example.
- Edera, Kata 4.0 start numbers: only vendor-affiliated paper or none. Kata 3.31/3.32 CVE: search summary only.
- gVisor Dec 2026 chain: one write-up (Corgea, citing Xint); I could not fetch the Xint or The Hacker News page (HTTP 403). The same page mentions "CVE-2026-96812" for a separate escape; not checked.
- Runloop to OpenAI claim (one third-party source): [unverified]. Runloop docs say only "winding down".
- Daytona price for VM vs container sandboxes: pricing page does not say if they differ.
- GitHub search API rate limit stopped further issue searches for Sprites, Railway, Blaxel, Freestyle (no public trackers found for these).
- `computesdk.com` public leaderboard pages were not fetched; I read the benchmark repo only.

## 12. Source list

S1 https://docs.e2b.dev/billing.md
S2 https://e2b.dev/pricing
S3 https://docs.e2b.dev/faq/sandbox-lifetime.md
S4 https://docs.e2b.dev/sandbox/persistence.md
S5 https://docs.e2b.dev/sandbox/fork.md
S6 https://docs.e2b.dev/sandbox/idempotency.md
S7 https://docs.e2b.dev/sandbox/lifecycle-events-webhooks.md
S8 https://github.com/e2b-dev/runtime (README.md, self-host.md, docs/ARCHITECTURE.md, embed/README.md; clone of e2b-dev/infra)
S9 https://github.com/e2b-dev/infra/issues/3899 (also 3897, 3888, 3875, 3876, 3880, 3878, 3803) and https://github.com/e2b-dev/E2B/issues/2254 (1031, 1034)
S10 https://e2b.dev/blog/postmortem-service-disruption-on-jan-13-2026
S11 https://status.e2b.dev/incidents/01KVYDD98RNPD48XQ9RREZFPN3/write-up
S12 https://vercel.com/docs/sandbox/pricing.md
S13 https://vercel.com/docs/sandbox/concepts.md
S14 https://vercel.com/docs/sandbox/concepts/persistent-sandboxes.md
S15 https://vercel.com/docs/sandbox/concepts/snapshots.md
S16 https://vercel.com/kb/guide/run-research-workspace-vercel.md
S17 https://github.com/vercel/sandbox/issues/363 (also 546, 518, 446, 394)
S18 https://github.com/daytonaio/daytona (README, tag v0.190.0 LICENSE)
S19 https://www.daytona.io/docs/en/sandboxes.md ; /billing.md ; /limits/
S20 https://www.daytona.io/pricing
S21 https://github.com/daytonaio/daytona/issues/5141 (also 5140, 5142, 5147, 5156)
S22 https://bex.co/blog/2026/09/09/daytona-closed-source-self-hostable-meaning
S23 https://www.daytona.io/dotfiles ("Daytona is going closed source. Here's why.", 2026-06-11)
S24 https://modal.com/docs/guide/sandbox-security-and-isolation.md ; /runtime-and-platform.md ; /sandbox-snapshots.md ; /sandbox-resources.md ; /sandbox-lifecycle.md ; /sandbox-scale.md ; https://modal.com/docs/examples/sandbox_pool.md ; https://modal.com/pricing
S25 https://modal.com/blog/modal-gvisor-maintainer
S26 https://github.com/modal-labs/modal-client/issues/3992 (also 4128)
S27 https://developers.cloudflare.com/containers/pricing/ ; /containers/platform/limits/ ; /containers/concepts/architecture/ ; https://developers.cloudflare.com/changelog/post/2026-04-13-containers-sandbox-ga/ ; https://developers.cloudflare.com/changelog/post/2026-09-30-sandbox-sdk-1-0/ ; https://blog.cloudflare.com/sandbox-ga ; https://github.com/cloudflare/containers/issues/277 (264, 265)
S28 https://github.com/cloudflare/sandbox-sdk (packages/sandbox/LICENSE)
S29 https://railway.com/sandboxes.md ; https://docs.railway.com/sandboxes.md ; https://railway.com/changelog/2026-09-18-railway-sandboxes.md
S30 https://blaxel.ai/products/sandboxes ; https://blaxel.ai/pricing ; https://www.baseten.co/blog/blaxel-is-joining-baseten-to-build-the-future-of-agentic-cloud/
S31 https://docs.freestyle.sh/v2/vms/about ; https://www.freestyle.sh/pricing
S32 https://cloud.morph.so/docs/developers
S33 https://fly.io/sprites.md ; https://docs.fly.io/sprites/sprites-2/overview.md ; /sprites/concepts/lifecycle.md ; /sprites/concepts/checkpoints.md ; https://fly.io/changelog/sprites-2-0-is-generally-available/ ; https://fly.io/blog/design-and-implementation/
S34 https://docs.fly.io/reference/suspend-resume.md ; https://fly.io/docs/about/pricing.md
S35 https://docs.together.ai/docs/together-code-sandbox.md ; https://docs.together.ai/docs/together-code-sandbox-legacy (via search)
S36 https://docs.runloop.ai/docs/transitions/overview
S37 https://northflank.com/pricing
S38 https://www.koyeb.com/blog/koyeb-is-joining-mistral-ai-to-build-the-future-of-ai-infrastructure (via search; docs page returned 403)
S39 https://www.baseten.co/blog/blaxel-is-joining-baseten-to-build-the-future-of-agentic-cloud/
S40 https://github.com/firecracker-microvm/firecracker (CHANGELOG.md, docs/snapshotting/snapshot-support.md, docs/nitro-sandboxes/README.md; issues 6464, 6265, 6319, 6485)
S41 https://github.com/cloud-hypervisor/cloud-hypervisor/releases
S44 https://corgea.com/research/gvisor-systrap-directfs-sandbox-escape-host-root-december-2026/ ; https://github.com/google/gvisor/releases
S45 https://modal.com/blog/modal-gvisor-maintainer
S46 https://gvisor.dev/blog/2026/04/23/scaling-agentic-rl-sandboxes-to-the-millions-with-gvisor-at-tencent/
S47 https://katacontainers.io/blog/kata-containers-4-0-0-release-overview/
S48 https://arxiv.org/abs/2501.04580 (Edera, revised April 2026) ; https://thenewstack.io/edera-adds-kvm-support/
S51 https://fly.io/learn/ai-sandbox-pricing.md (competitor-written: Fly sells Sprites)
S52 https://www.windmill.dev/platform/sandboxes
S53 https://www.docker.com/blog/why-microvms-the-architecture-behind-docker-sandboxes/ ; https://docs.docker.com/sandboxes-cli/
S54 https://github.com/lima-vm/lima (README)
S55 https://github.com/apple/container ; https://github.com/apple/containerization (README); https://www.theregister.com/devops/2026/06/11/apple-gives-mac-devs-a-wsl-ish-thing-to-call-their-own/5254153 (via search)
S56 https://github.com/alibaba/OpenSandbox (README)
S57 https://github.com/kubernetes-sigs/agent-sandbox (README)
S58 https://github.com/superradcompany/microsandbox (README)
S59 https://github.com/kodeine/sandboxes (README, LEARNINGS.md)
S60 https://blog.logrocket.com/comparing-ai-agent-sandbox-platforms-e2b-modal-daytona-and-more/
S61 https://bex.co/blog/2026/10/04/superagent-sandbox-benchmark-cold-start-concurrency ; https://github.com/computesdk/benchmarks (README, SPONSORSHIP.md, benchmarks/sandbox/tti.bench.ts)
S62 https://docs.cloud.google.com/kubernetes-engine/docs/concepts/machine-learning/agent-sandbox (via search)
S63 https://arxiv.org/abs/2610.39711 (Sandman)
S64 https://www.computesdk.com/benchmarks (not fetched)
S65 https://www.superagent.sh/blog/ai-code-sandbox-benchmark-january-2026
S66 https://www.getqpro.com/blog/sandbox-startup-benchmark-2026
S67 https://arxiv.org/abs/2606.08433
S68 https://temporal.io/blog/temporal-sandbox-orchestration-harness-the-missing-layer-for-running-agents.md
S69 https://www.inngest.com/docs/learn/durable-agents
S70 https://github.com/triggerdotdev/trigger.dev (docs/compute-private-beta.mdx, docs/ai-chat/how-it-works.mdx, docs/how-it-works.mdx, LICENSE)
S71 https://www.startuphub.ai/ai-news/artificial-intelligence/2026/trigger-dev-s-eric-allam-on-durable-ai-agents.md (via search summary)
S72 https://docs.hatchet.run/v1/sandboxes/providers ; /using-sandboxes ; /sandbox-identity
S73 https://restate.dev/blog/durable-coding-agent-with-restate-and-modal
S74 https://openai.com/index/the-next-evolution-of-the-agents-sdk/ (via search)


---

# Part D. Anti-bot, fingerprinting and legal


Scope: defensive and compliance research for a crawler PRODUCT. This section describes how detection works and what is known to pass. It is not a bypass guide.

Tags: [read-source] code or repo file I read. [read-docs] official docs or standard text I read. [issue] GitHub issue or PR. [blog] blog, news or law-firm note. [paper] academic paper. [unverified] I did not confirm it from a primary source.

Benchmark flags: VENDOR = run by a company that sells in the field. INDEPENDENT = no sale of bot-bypass or bot-defense product that I could find. Each number lists who ran it, when, targets, sample.

Working copies of the sources are in `<research-cache>/repos8/D-antibot-legal/`.

---

## 0. Ten-line summary

1. Detection is layered: IP, then TLS, then HTTP/2 or HTTP/3, then headers, then JavaScript environment, then behaviour, then cross-site statistics. The cheapest layers run before any JavaScript.
2. A mismatch between layers is worse than an honest name. A Chrome user agent on a non-Chrome handshake is a stronger signal than a client that says what it is. [blog, VENDOR] https://ujeebu.com/blog/new-headless-browsers-for-scraping-and-ai-agents
3. Chrome randomises TLS extension order, so JA3 is unstable. JA4 sorts extensions and survives this. [blog] https://www.fastly.com/blog/a-first-look-at-chromes-tls-clienthello-permutation-in-the-wild ; [read-source] https://github.com/FoxIO-LLC/ja4/blob/main/technical_details/JA4.md
4. The post-quantum key share changes the ClientHello size and can drop the padding extension. This changes JA4. Lightpanda 1.0.0 showed this with real block effects. [issue] https://github.com/lightpanda-io/browser/issues/3804
5. HTTP-only impersonation (curl-impersonate and its wrappers) is well maintained in Dec 2026 and tracks Chrome up to 154. Real Chrome was at 159 to 161 in the same month. [read-source] https://github.com/lexiforest/curl-impersonate ; [blog] https://news.sulat.com/2026/12/28/blood-browser-stealth/
6. The classic Runtime.enable "console getter" CDP check stopped working in Chrome 137 (V8 change, May 2025). Other CDP side effects remain. A from-scratch engine has no Chrome CDP at all. [blog] https://blog.castle.io/why-a-classic-cdp-bot-detection-signal-suddenly-stopped-working-and-nobody-noticed/
7. Independent evidence on from-scratch engines is thin and mostly negative on protected sites. Lightpanda fails Turnstile (open issue since 2026-03). A Blood Browser fork matches Chrome 159 JA4 exactly and passes public test pages. It opens the same 6 of 12 protected sites as the stock browser (maker's data). Sections 4 and 5.
8. Legal centre of gravity moved in 2026 from CFAA to DMCA 1201 (anti-circumvention) and to contract and tort theories. CFAA is weak against agents that act through the user's machine. Section 6.
9. For EU AI training crawlers, robots.txt (RFC 9309) is the named minimum in the GPAI Code of Practice, and circumvention of access controls is a separate commitment. [read-docs] https://code-of-practice.ai/?section=copyright
10. IETF AI-preferences vocabulary and Web Bot Auth are still Internet-Drafts. Neither is an RFC on 2026-12-28. Cloudflare already uses Web Bot Auth in production for verified bots and signed agents. Sections 3.5 and 6.

---

## 1. Network-layer fingerprints

### 1.1 TLS: JA3, JA4, JA4+

| Item | Fact | Tag and source |
|---|---|---|
| JA3 | Uses the extension order as a feature. | [blog] https://www.fastly.com/blog/a-first-look-at-chromes-tls-clienthello-permutation-in-the-wild |
| Chrome permutation | Chrome shuffles ClientHello extensions. About 15! orderings. Almost every connection has a new JA3. Fastly saw the old Chrome JA3 fall from 2023-01-20. Feature planned for Chrome 110, seen in 108 and 109. | [blog] same URL |
| JA4 | Fingerprint = protocol (t, q or d), TLS version, SNI flag, cipher count, extension count, first ALPN value, then a 12-char hash of sorted ciphers, then a 12-char hash of sorted extensions plus signature algorithms. GREASE is ignored. | [read-source] https://github.com/FoxIO-LLC/ja4/blob/main/technical_details/JA4.md |
| JA4 family | JA4 (TLS), JA4S, JA4H (HTTP), JA4L (latency), JA4X (X.509), JA4SSH, JA4T and JA4TS (TCP), JA4D (DHCP), JA4Scan. | [read-source] https://github.com/FoxIO-LLC/ja4 (README) |
| JA4 licence | JA4 TLS client fingerprint is BSD-3. The other JA4+ methods use the FoxIO License 1.1. A product that computes JA4H or JA4T must read that licence. | [read-source] https://github.com/FoxIO-LLC/ja4/blob/main/License%20FAQ.md |
| Release status | JA4 repo release v1.1.0 on 2026-12-15. v1.0.0 on 2026-08-14. | [read-source] `gh api repos/FoxIO-LLC/ja4/releases` |
| Cloudflare JA4 Signals | Per-JA4 aggregates over the last hour: h2h3_ratio, heuristic_ratio, browser_ratio, cache_ratio, UA rank, path rank, request rank, IP rank, quantiles. Cloudflare says it sees more than 15 million unique JA4 values and over 500 million user agents per day. | [blog, VENDOR] https://blog.cloudflare.com/ja4-signals/ (2024-08-12) |
| Why this matters | A client that is rare for its claimed UA gets a low "browser_ratio". A fingerprint is judged against the traffic that shares it, not only against a fixed list. | [blog, VENDOR] same URL |

### 1.2 Post-quantum key share and the fingerprint

| Item | Fact | Tag and source |
|---|---|---|
| Chrome switch | Chrome 131 moved from Kyber (0x6399) to ML-KEM (0x11EC) hybrid key share. Chrome offers a key share for it in the first flight. | [blog] https://security.googleblog.com/2024/09/a-new-path-for-kyber-on-web.html (2024-09-13) |
| Effect on size | A hybrid ML-KEM share is large. In Lightpanda 1.0.0 the ClientHello gained X25519MLKEM768 and lost the padding extension (21). Extension count went 11 to 10. JA4 changed from `t13d1711h2_5b57614c22b0_5894756fee65` to `t13d1710h2_5b57614c22b0_95ca0cbbc74b`. | [issue] https://github.com/lightpanda-io/browser/issues/3804 |
| Effect on blocks | Same host, datacenter IP. Two Akamai-fronted .gov pages went from 97 KB and 138 KB pages to `Access Denied` (340 B). One Cloudflare site went from `Just a moment...` to a real homepage. From a residential IP the Akamai pages still loaded. So the verdict mixes IP reputation and client fingerprint. | [issue] same URL. Single reporter, a user with an AI agent, 4 runs per cell. Treat as an anecdote. |
| Maintainer reply | Nightly build added `--http-curves` that passes the value to libcurl. It fixed the reporter's case. | [issue] same URL |
| Same Chrome, two JA4 | One Chrome 157 binary sent 18 TLS extensions when launched by Puppeteer or Python libraries and 17 when launched by Playwright or Patchright. | [blog, VENDOR] https://ujeebu.com/blog/new-headless-browsers-for-scraping-and-ai-agents (2026-11-19) |
| Implication | A TLS stack that copies one Chrome release must also copy its padding, ALPS, certificate compression, GREASE and PSK behaviour. Cipher list alone is not enough. | [inference] from the rows above and from the curl-impersonate profile notes |

### 1.3 HTTP/2 and HTTP/3

| Item | Fact | Tag and source |
|---|---|---|
| Akamai HTTP/2 fingerprint | Four parts: SETTINGS, WINDOW_UPDATE, PRIORITY, pseudo-header order. Source: Akamai Black Hat EU 2017 talk, more than 10 million connections, 40,000 user agents. | [paper, VENDOR] https://www.blackhat.com/docs/eu-17/materials/eu-17-Shuster-Passive-Fingerprinting-Of-HTTP2-Clients.pdf (secondhand via search summary) |
| Example strings | Chrome 136: `1:65536;2:0;4:6291456;6:262144\|15663105\|0\|m,a,s,p`. Firefox 138: `...\|12517377\|0\|m,p,a,s`. Safari 18.4: `...\|10420225\|0\|m,s,a,p`. | [blog] https://dev.to/lexiforest/http3-fingerprints-identifying-clients-in-the-quic-era-2k3d |
| libcurl default | Lightpanda sends `3:100;4:65536;2:0\|1048510465\|0\|m,s,a,p`. That is plain libcurl. It did not change across the BoringSSL bump. | [issue] https://github.com/lightpanda-io/browser/issues/3804 |
| Ladybird finding | Maintainer found Cloudflare Turnstile hard-blocked a curl with Safari headers but passed a curl with Safari's exact ClientHello and H2 preface. A half match did not pass. "Libcurl's own shape is well-recognized ... as the common signature of a bot." | [issue] https://github.com/LadybirdBrowser/ladybird/pull/12725 (2026-10-15, closed, superseded by #12750, also closed unmerged) |
| HTTP/3 | A "perk" fingerprint is proposed: HTTP/3 SETTINGS plus pseudo-header order. Chrome sends a GREASE setting. Same article claims HTTP/3 is about 35% of traffic in 2025. | [blog] same lexiforest URL |
| QUIC | Transport parameters and Initial packet shape are described as fingerprint inputs. No independent block-rate evidence found. | [blog, VENDOR] https://scrapfly.io/blog/posts/http2-http3-fingerprinting-guide (not fetched); gap |
| Header order and case | wreq README: some WAFs reject lowercase HTTP/1 headers, so wreq keeps header case. | [read-source] https://github.com/0x676e67/wreq README |
| Client hints | Lightpanda sends `Sec-Ch-Ua` with brand `Lightpanda` and refuses an override. Blood Browser upstream also names itself in client hints. | [read-source] `browser/src/Config.zig` lines 130 and 1182-1190 (commit e44e84f); `bb/pkg/net/identity.blood` (commit 5d4a9ed) |
| TCP and OS | Some detectors read TCP traits. An April 2026 survey of 11 hosted stealth browsers saw "Linux TCP characteristics" under a Windows or Mac user agent. | [blog, INDEPENDENT individual, n=11, one day] https://incoherency.co.uk/blog/stories/stealth-browser-survey-april-2026.html |

---

## 2. HTTP client impersonation tools (state on 2026-12-28)

All repo data from `gh api` on 2026-12-28 and from shallow clones.

| Tool | Language | Last release | Stars | Chrome coverage (latest) | Notes | Tag |
|---|---|---|---|---|---|---|
| curl-impersonate (lexiforest fork) | C, curl 8.23.0 in 2.3.0 | v2.5.0 on 2026-12-23 | 2,979 | `chrome154` (macOS 26). Also 150, 151, 152 (Win and macOS), 145, 146, 142 and older. H3 fingerprints for 145 and later. | Adds ECH, ZSTD, X25519MLKEM, extension order control, H3 and QUIC. Also Safari 27, Firefox 160, Tor 14.5. Commercial support offered. | [read-source] https://github.com/lexiforest/curl-impersonate README |
| curl-impersonate (lwthiker original) | C | v0.6.1 on 2024-03-02 | 7,321 | Old | Last push 2024-07-18. Stale. | [read-source] `gh api repos/lwthiker/curl-impersonate` |
| curl_cffi | Python over curl-impersonate | PyPI 0.17.1. GitHub v0.18.0b1 on 2026-12-24 | 7,071 | Targets up to `chrome154`, plus chrome151/152 macOS | Active. | [read-docs] https://curl-cffi.readthedocs.io/en/latest/impersonate/targets.html |
| impit (Apify) | Rust, reqwest and rustls | py 0.15.4 (2026-12-02). js 0.14.10 (2026-12-08) | 688 | Source has profiles up to `chrome_157`, `firefox_158`, iOS Safari, okhttp. README says 21 profiles. | Default HTTP client in Crawlee v4 per earlier report. Uses rustls, not BoringSSL. README speed table is Apify's own (VENDOR). | [read-source] https://github.com/apify/impit |
| wreq and wreq-util | Rust, BoringSSL | wreq v0.16.5 (2026-11-25). wreq-util 0.2.1 (2026-11-10) | 1,164 and 112 | "100+ device profiles" claimed. I did not list them. | README says it controls TLS and H2 parts instead of parsing JA3 strings. Sponsor banner is a CAPTCHA-solving service. | [read-source] https://github.com/0x676e67/wreq |
| tls-client (bogdanfinn) | Go, with C bindings | v1.18.1 (2026-11-11) | 1,996 | `chrome_154` and `_PSK` variants, 150, 152 | Active. | [read-source] `profiles/profiles.go` |
| uTLS | Go | v1.8.2 (2026-01-13). Last push 2026-11-18 | 2,674 | Not checked | Library for ClientHello control. | [read-source] `gh api repos/refraction-networking/utls`; Chrome profile list [unverified] |
| Camoufox | Firefox fork | v159.0-beta.54 (2026-12-28) | 15,270 | n/a (Firefox 159) | Active. Fingerprints are spoofed inside the engine. | [read-source] `gh api repos/daijro/camoufox` |

Observations:

- Chrome ships fast. Sulat used Chrome 159 and 161 in Dec 2026. curl-impersonate's newest Chrome target is 154. impit's newest is 157. The lag is 3 to 7 major versions. A site can compare the claimed version against the handshake of that exact version. [blog] https://news.sulat.com/2026/12/28/blood-browser-stealth/ ; [read-source] the repos above. The effect of the lag on block rates: not found.
- Impersonation covers the network layer only. It has no JavaScript engine. It cannot pass a managed JavaScript challenge by itself. [read-docs] https://developers.cloudflare.com/bots/concepts/bot-detection-engines/
- Ladybird (an independent browser engine) tried curl-impersonate for TLS and H2 parity in Oct 2026. It then proposed to send its own UA name instead, and closed both PRs unmerged. [issue] https://github.com/LadybirdBrowser/ladybird/pull/12750

---

## 3. Browser-level detection

### 3.1 What detectors read

| Signal | How it is used | Tag and source |
|---|---|---|
| `navigator.webdriver` | Chrome sets true under automation. Flag `--disable-blink-features=AutomationControlled` clears it. A weak signal alone. | [read-docs] https://github.com/rebrowser/rebrowser-bot-detector README |
| CDP `Runtime.enable` | With the Runtime domain on, Chrome serialises console arguments to send over CDP. A getter on `error.stack` fired during that serialisation. V8 commits of 2025-05-07 and 2025-05-09 made inspector previews skip user getters. The classic check went silent (Chrome 137). Remaining checks look at `Error.prepareStackTrace` and a second read of `name`. | [blog, vendor researcher at Castle] https://blog.castle.io/why-a-classic-cdp-bot-detection-signal-suddenly-stopped-working-and-nobody-noticed/ (2025-08-28); [read-docs] rebrowser README |
| Source URL, main-world calls, bypassCSP, viewport 800x600 or 1280x720 | Extra automation tells in rebrowser's public test page. | [read-docs] same README |
| Headless strings and CreepJS | Stock Chrome headless: UA says `HeadlessChrome`, CreepJS "100% headless". | [blog, VENDOR] https://ujeebu.com/blog/new-headless-browsers-for-scraping-and-ai-agents |
| Header-level signals | In a 10,000-site study, 75% of blocks that hit Chromium-headless only were caused by header-level signals alone. | [paper, INDEPENDENT] https://arxiv.org/abs/2606.14525 (2026-06) |
| Canvas, WebGL, audio, fonts, hardware | Used for fingerprint and for consistency checks (claimed OS against GPU string, fonts, core count). Real Chrome on a GPU-less server scored 86 points of hardware and OS risk. A Chrome-claiming engine with a software GPU scored 26. The scorer measures a list of clues, not closeness to a real user. | [blog, INDEPENDENT reviewer] https://news.sulat.com/2026/12/28/blood-browser-stealth/ |
| Worker scope | Fingerprint spoofing injected into the page does not reach workers. CreepJS read real values through workers. Issue open since 2022-08-29, last activity 2026-12-25. Maintainers wait for automation libraries. | [issue] https://github.com/apify/fingerprint-suite/issues/64 |
| Inconsistency across attributes and time | A data-driven rule set found inconsistent fingerprint attributes in evasive bot traffic. Rules cut evasion by 48.11% (DataDome) and 44.95% (BotD) in that data. | [paper, INDEPENDENT academic] https://arxiv.org/abs/2406.07647 (2024, rev 2025) |
| Behaviour | Mouse and keyboard timing. A 2026 stress test says an agent with forked Chromium plus generated human-like traces got 89% page access on a third-party benchmark. Timing between actions stays a signal. | [paper] https://arxiv.org/abs/2611.31962 (2026-11-24) |
| Agent fingerprints | Nine honeypots and six LLM web agents. Every agent could be told apart from humans and from each other using network, HTTP and browser layers. Some bypassed all tested defences. Stealth add-ons often raised detectability. | [paper, INDEPENDENT academic] https://arxiv.org/abs/2606.30119 (2026-06-29) |

### 3.2 Study: how often detection blocks measurement browsers

[paper, INDEPENDENT academic] https://arxiv.org/abs/2606.14525 "Detecting Bot Detection" (2026-06-12). 10,000 sites, 4 browser configurations, 40K page visits.

| Result | Value |
|---|---|
| Chromium headless soft-block rate | 15% (others 7%) |
| Blocks attributable to bot detection | 82% (59% vendor-confirmed, 23% inferred) |
| Provider block rates named | Cloudflare 37%, Akamai 26% (as stated in the abstract) |
| Papers in top venues that omit any mention of bot-detection blocking | 83% |

### 3.3 Vendor detection engines (as the vendors describe them)

| Vendor | What it says | Tag and source |
|---|---|---|
| Cloudflare | Four engines: heuristics (known bad fingerprints), JavaScript detections (headless and bad fingerprints, optional), Adaptive Intelligence (supervised ML, most detections, bot score 1 to 99), anomaly and behaviour. Legacy anomaly engine retired. | [read-docs, VENDOR] https://developers.cloudflare.com/bots/concepts/bot-detection-engines/ (updated 2026-11-05) |
| Cloudflare challenge volume | 7.6 billion challenges per day. | [blog, VENDOR] https://blog.cloudflare.com/the-most-seen-ui-on-the-internet-redesigning-turnstile-and-challenge-pages/ |
| Cloudflare Radar 2026 | About three in five HTML requests on its network came from bots. Search crawlers about 19% and AI training crawlers about 18% of verified bot requests by Nov 2026. | [blog, VENDOR] https://blog.cloudflare.com/radar-2026-year-in-review/ (2026-12-16) |
| DataDome | TLS fingerprint judged two ways: no known client, or mismatch with claimed OS and browser. Also HTTP header and TCP stack fingerprints. | [blog, VENDOR] https://datadome.co/engineering/how-tls-fingerprinting-reinforces-datadomes-protection/ (page needs JS, read via search snippet; [unverified]) |
| Imperva | "Over 700 dimensions", device fingerprint, behaviour, ML. | [read-docs, VENDOR] https://imperva.com/products/bot-detection-mitigation |
| Kasada | Claims checks without CAPTCHA, own VM-based client checks. Names "retooling" as the attacker pattern. | [read-docs, VENDOR] https://www.kasada.io/product/ (marketing; no technical depth) |
| Akamai | HTTP/2 fingerprint (2017). Product internals not found in primary docs. | gap |
| HUMAN / PerimeterX | Client sensor and ML scoring. Only third-party descriptions found. | [unverified] |

### 3.4 Public detector pages (use as test suites, not as proof)

| Page | What it covers | Source |
|---|---|---|
| rebrowser-bot-detector | CDP and automation leaks: runtimeEnableLeak, sourceUrlLeak, mainWorldExecution, navigatorWebdriver, bypassCsp, viewport, useragent, headless | [read-source] https://github.com/rebrowser/rebrowser-bot-detector ; page https://bot-detector.rebrowser.net/ |
| CreepJS | "How headless" score, lies detection, worker comparison. Repo last push 2026-06-11. | [read-source] https://github.com/abrahamjuliot/creepjs |
| Sannysoft | About 30 classic checks. Old checks. | [blog] https://bot.sannysoft.com/ (used by ujeebu and Sulat) |
| tls.peet.ws | Shows JA4, Akamai H2 string, extension list. Used in Lightpanda #3804. | [issue] https://tls.peet.ws/api/all |
| browserleaks, Pixelscan, BrowserScan, Fingerprint-Scan, Am I a Bot | Consumer-style scorers. Rank by clue lists. | [blog] https://news.sulat.com/2026/12/28/blood-browser-stealth/ |

Caution: a public test page passing does not predict a real site result. Sulat shows real Chrome scored 100 (bot-like) on Fingerprint-Scan on a GPU-less server while a software-GPU engine scored 52. [blog, INDEPENDENT reviewer] same URL.

### 3.5 AI-agent specific measures, 2025 to 2026

| Date | Event | Tag and source |
|---|---|---|
| 2025-07-01 | Cloudflare default: block AI crawlers on new domains unless they pay. Pay per crawl private beta: HTTP 402 with `crawler-price`, retry with `crawler-exact-price`, Cloudflare is merchant of record. Crawlers register a Web Bot Auth key directory and sign requests. | [blog, VENDOR] https://blog.cloudflare.com/content-independence-day-no-ai-crawl-without-compensation/ ; https://blog.cloudflare.com/introducing-pay-per-crawl/ |
| 2025-08-04 | Cloudflare delisted Perplexity as verified bot after tests on new domains with a no-crawl robots.txt. It saw an undeclared crawler with a generic Chrome UA, rotating IPs and ASNs, millions of requests a day across tens of thousands of domains. Perplexity disputes this (not checked). | [blog, VENDOR] https://blog.cloudflare.com/perplexity-is-using-stealth-undeclared-crawlers-to-evade-website-no-crawl-directives/ |
| 2025-08-28 | "Signed agents" class: Web Bot Auth signatures (RFC 9421, Ed25519, key directory at `/.well-known/http-message-signatures-directory`). First cohort: ChatGPT agent, Goose, Browserbase, Anchor Browser. Cloudflare Browser Rendering is signed and scored 1. | [blog, VENDOR] https://blog.cloudflare.com/signed-agents/ |
| 2026 | Web Bot Auth docs updated 2026-12-18. Directory must be signed. Only Ed25519. Some RFC 9421 parameters are unsupported (`@query-param`, `sf`, `bs`, `key`, `req` on fields). Private keys must stay on operator servers. | [read-docs, VENDOR] https://developers.cloudflare.com/bots/concepts/bot/verified-bots/web-bot-auth/ |
| 2026-05 | Google tests Web Bot Auth on a subset of Google-Agent traffic. Not all Google agents sign. Googlebot still uses reverse DNS. | [blog] https://www.searchenginejournal.com/google-testing-web-bot-auth-to-verify-ai-agent-requests/573949/ (not opened; [unverified]) |
| 2026-07-01 | Cloudflare splits AI traffic into Search, Agent, Training. Per category: Allow, Block on pages that serve ads, Block everywhere. | [read-docs, VENDOR] https://blog.cloudflare.com/bot-preference-sync/ (2026-08-21) |
| 2026-07-01 | Monetization Gateway (x402, stablecoin) waitlist. Beta 2026-09-30. | [blog, VENDOR] https://blog.cloudflare.com/monetization-gateway/ ; https://blog.cloudflare.com/monetization-gateway-beta/ |
| 2026-07-28 | Docs page still says "Pay per crawl is currently in closed beta." | [read-docs, VENDOR] https://developers.cloudflare.com/ai-crawl-control/features/pay-per-crawl/what-is-pay-per-crawl/ |
| 2026-09-15 | Reported new default: Training and Agent blocked on pages with ads, Search allowed, for new zones. I could not find this in a Cloudflare primary page. | [unverified] secondary blogs, e.g. https://blankspace.so/blog/cloudflare-september-2026-ai-crawler-defaults/ |
| 2026-10-16 | "Continuous accountability for Verified bots": scores bots on robots.txt compliance and on slowing down after HTTP 429. Trust band rises or falls. Scores to appear on Radar. | [blog, VENDOR] https://blog.cloudflare.com/verified-bots-accountability/ |
| 2026-11-05 | "Agents aren't humans (but they kinda are)": remote agents are intermediaries like proxies. Blocking all intermediaries stops working if most traffic is agentic. | [blog, VENDOR] https://blog.cloudflare.com/trusted-agent-delegation/ |
| 2026-H1 | TollBit H1 2026 report: about 15% of AI page fetchers reached disallowed URLs. ChatGPT-User 54% on sites that disallowed it. OpenAI docs say user-triggered fetches "may not" follow robots.txt. | [blog, VENDOR (TollBit sells paywall tooling)] https://ppc.land/15-of-ai-page-fetchers-in-europe-reached-disallowed-urls-tollbit-finds/ (secondary; primary report not found) |

Cloudflare says Browser Run (its own agent browser) is "always identified as bot traffic". [blog, VENDOR] quoted in https://ujeebu.com/blog/new-headless-browsers-for-scraping-and-ai-agents

---

## 4. What a from-scratch engine can and cannot pass

Engines covered: Lightpanda (Zig, V8, libcurl with BoringSSL, html5ever), Blood Browser (Blood, own JS engine, own TLS and HTTP/2), Ladybird (C++), Obscura (Rust), Moli, Kitesurf (Cloudflare, on workerd).

### 4.1 Lightpanda: facts from source and issues

| Fact | Tag and source |
|---|---|
| Default UA is `Lightpanda/1.0`. The config validator refuses a `--user-agent` that contains "Mozilla". Client-hint brand is `Lightpanda`. | [read-source] `browser/src/Config.zig` (commit e44e84f, 2026-12-28), lines 1174, 2011, 1182-1190 |
| `navigator.webdriver` returns false at all times. | [read-source] `browser/src/browser/webapi/Navigator.zig` line 142 |
| Canvas 2D, WebGL, WebGL2, OffscreenCanvas, Web Audio, workers and service workers exist as files. Depth of fidelity not tested here. | [read-source] `browser/src/browser/webapi/` |
| HTTP stack is libcurl with BoringSSL. 1.0.0 (Oct 2026) changed ClientHello (PQ share). H2 string is libcurl default. | [issue] https://github.com/lightpanda-io/browser/issues/3804 |
| `--obey-robots` defaults to false in the CLI help text on 2026-12-28. | [read-source] `browser/src/help.zon` lines 649-651 |
| Maintainer, Jan 2025: "Lightpanda is very easy to spot regarding its differences with mainstream browsers, and it will take time to fill the gap." | [issue] https://github.com/lightpanda-io/browser/issues/397 |
| Turnstile widget fails with error 300030 ("Widget hung"). Opened 2026-03-16, still open. Later nightly: crash fixed, iframe starts, then `TypeError: no access` in the challenge script on every tick, so no token. | [issue] https://github.com/lightpanda-io/browser/issues/1869 |
| Crash on a Cloudflare-protected page fixed (closed). | [issue] https://github.com/lightpanda-io/browser/issues/1226 |
| Haskell infrastructure report (2026-08-06): Lightpanda UA flooded GitLab. Anubis missed it because it filtered `LightPanda`. Admin analysis: 1.4 million IPv4, 225 countries, residential-proxy pattern. A maintainer said robots.txt failed to parse (Anubis page returned) and default was "allow". Issue still open. | [issue] https://github.com/lightpanda-io/browser/issues/3156 |
| Request to turn on robots.txt by default (closed, merged into #3156). Commenters report 177,307 IPs with at most 16 hits per IP. | [issue] https://github.com/lightpanda-io/browser/issues/3234 |
| Open bug 2026-12-18: with `--obey-robots`, a robots.txt timeout lets the request through and the wait repeats. | [issue] https://github.com/lightpanda-io/browser/issues/5270 |

Lesson from #3156: the project's own honest UA made blocking easy (good for site owners). Misuse by third parties with residential proxies still harmed sites. A crawler product that ships robots.txt off by default inherits this reputation risk. [inference]

### 4.2 Lightpanda: benchmark evidence

| Study | Who ran it and flag | Date | Targets and sample | Result |
|---|---|---|---|---|
| ScrapeOps benchmark page | ScrapeOps, sells proxy aggregation. Labelled "Independent ScrapeOps benchmark". VENDOR-adjacent. | Test of 2026-12-02, Lightpanda 1.0.2 via Puppeteer CDP, residential proxy, Ubuntu Docker | 10 websites, 5 bot-detection pages, 15 fingerprint tests, 15 open-source browsers | Overall 43.9/100, rank 6 of 15. Fingerprint 38/100 (rank 10 of 15). Bot-detection average 19.6. Website average success 36.8%. Per site: bestbuy 11%, g2 0%, glassdoor 0%, google 0.2%, indeed 18.8%, walmart 68.1%, zillow 71.2%, amazon 37.9%, bing 79.8%, booking 81.4%. Faults noted: CDP flags, no fonts or plugins, impossible viewport. https://scrapeops.io/web-scraping-tools/lightpanda/ [blog] |
| Ujeebu "13 headless browsers" | Ujeebu, sells a scraping API. VENDOR. | 2026-11-19, Lightpanda 1.0.4 | About 40 page loads per browser, one cloud VM, public test pages only, no CAPTCHA solving | Sannysoft: 7 of 30 checks failed. Rebrowser flags: 8. CreepJS headless 0%. Claims nothing but `Lightpanda/1.0`. https://ujeebu.com/blog/new-headless-browsers-for-scraping-and-ai-agents [blog] |

Caveat on both: an honest UA is blocked by some sites by design, so low per-site rates measure policy as well as detection. [inference]

### 4.3 Blood Browser (target of the user's plan) and its fork

| Fact | Tag and source |
|---|---|
| Upstream states: "Sites that block bots will block this one too. It gives its own name and doesn't hide." And "Stealth. Pages that block automated browsers will block this one." | [read-source] `bb/README.md` line 214; `bb/docs/SUPPORT.md` line 27 (commit 5d4a9ed, 2026-12-28) |
| Default UA ends with `blood-browser/0.1` after a `Chrome/151.0.0.0` token. Client hints say `blood-browser` only. | [read-source] `bb/pkg/net/identity.blood` lines 1-14 |
| `navigator.webdriver` is true when a program controls the page. TLS and H2 are Blood's own, unaudited. | [read-source] prior report `docs/research/01-blood-browser-pool.md` section F (cites `win_global.blood:139-140`) |
| Fork "Blood Browser Stealth" by Undetected Labs: one profile, Chrome 159 on Linux x86_64. Claims Chrome 159 ClientHello with matching ciphers, extensions, GREASE, real hybrid X25519MLKEM768, ALPS, certificate compression, resumption. Also H2 settings, header order, client hints, WebGL strings, Web Audio, storage partitioning. "Not an anti-detect browser": no rotation. | [read-source, VENDOR] https://github.com/undetectedlabs/blood-browser-stealth README lines 100-117 |
| Independent check by a reviewer (Sulat, 2026-12-28): fork JA4 `t13d1517h2_8daaf6152771_cb7bf5808d99` equals real Chrome 159 on the same machine. Stock JA4 `t13d1111h2_47af8f603342_72f70e391161`. | [blog, INDEPENDENT reviewer, 2 visits per page] https://news.sulat.com/2026/12/28/blood-browser-stealth/ |
| Same reviewer, public test pages: stock fails (Pixelscan Bot, BrowserScan Robot, Sannysoft 3 failed groups, CreepJS 33%). Fork passes (Pixelscan Human, BrowserScan Normal, Sannysoft all, CreepJS 0%). Fingerprint-Scan gave the fork 52 and "person". | [blog, INDEPENDENT reviewer] same URL |
| Same reviewer: about one third of Chrome's JavaScript interfaces are missing in the fork. No video or sound. No WebRTC connection. Software GPU is visible. Timezone is UTC unless set. One identity for all users (same fingerprint ID twice). | [blog, INDEPENDENT reviewer] same URL |
| Maker's protected-site test (12 sites, home connections, 1 page per site, 2 runs): stock opens 6, fork opens 6. Both: Ticketmaster, Wizz Air, Priceline, IAAI, Nordstrom. Only stock: DataDome homepage. Only fork: Cloudflare forum. Neither: Hermes, Mr Porter, Google Search, Amazon, Reddit. Reviewer notes plain curl also opened Ticketmaster and Wizz Air home pages. | [blog, VENDOR data; INDEPENDENT commentary] same URL (reviewer did not repeat this part) |
| Maker's composite score: stock 34.2, fork 69.0. All gain came from bot-test pages, none from protected sites. | [blog, VENDOR] same URL |

Reading: the fork shows that a from-scratch TLS and H2 stack in Blood can match a real Chrome release at JA4 level (reviewer-verified). It also shows that matching the network layer and the public test pages did not open more protected sites (maker data). [inference]

### 4.4 Other from-scratch engines

| Engine | Evidence | Tag and source |
|---|---|---|
| Ladybird | Turnstile hard-blocked Ladybird on apnews.com and politico.com (PR text, 2026-10-15). Newsletter of May 2026 says it passes Turnstile after months of web-compat work plus a change at Cloudflare. Xenon fork: Chrome UA on a Ladybird handshake was rejected. Cloudflare lets Ladybird through when the UA says Ladybird. Proposed fix of using its own UA was closed unmerged. | [issue] https://github.com/LadybirdBrowser/ladybird/pull/12725 ; [blog] https://ladybird.org/newsletter/2026-05-31/ |
| Obscura (Rust) | Default build: Chrome 143 UA but HTTP/1.1 only, not Chrome-like. Stealth build: Chrome-like network, CreepJS "20% stealth" (lies detected). | [blog, VENDOR] https://ujeebu.com/blog/new-headless-browsers-for-scraping-and-ai-agents |
| Moli | Passed all 30 Sannysoft checks. TLS handshake did not look like Chrome. | [blog, VENDOR] same URL |
| Kitesurf (Cloudflare) | Announces itself as bot traffic. webdriver on. | [blog, VENDOR] same URL |

### 4.5 Can pass / cannot pass (evidence-based)

| Layer | A from-scratch engine can | A from-scratch engine struggles with |
|---|---|---|
| TLS and H2 | Match one Chrome release if the stack is its own (Blood fork: JA4 match verified by a reviewer). Lightpanda via libcurl is limited to curl's shape without a profile layer. | Keeping up with each Chrome release (ClientHello changed with PQ share, ALPS, compressed certs). One profile means one fingerprint for all users. |
| Headers and client hints | Easy to copy. | Must agree with the handshake and JavaScript values. |
| JS API surface | Pass old public test pages. | About one third of Chrome interfaces missing in the fork (reviewer count). Turnstile "hung" in Lightpanda (issue #1869). |
| Canvas, WebGL, fonts | Software output exists. | Software renderer is visible. Font set, hardware class and GPU string must agree. Blood limits WebGL draw time to 1.2 s then 350 ms (`SUPPORT.md`). |
| Automation leaks | No Chrome CDP leak, because there is no Chrome DevTools in it. [inference] | Its own CDP server has side effects (Lightpanda: "critical automation signals via CDP flags" per ScrapeOps). Not tested for Blood. |
| Behaviour | Scripted input is possible. | Input timing is a measured signal. [paper] https://arxiv.org/abs/2611.31962 |
| IP reputation | Not an engine matter. | Datacenter IPs lowered results in Lightpanda #3804 and the Sulat test. |
| Cross-session clustering | One identity for all users makes clustering easy. | Cloudflare scores a fingerprint against all traffic that shares it. [blog, VENDOR] https://blog.cloudflare.com/ja4-signals/ |

---

## 5. Block-rate and benchmark evidence, with flags

| Source | Flag | Who and when | Targets and sample | Headline | URL |
|---|---|---|---|---|---|
| Scrapeway monthly | Says no sponsors or affiliates, pays for every plan. Owner not stated on the pages I read. Treat as INDEPENDENT-claimed, owner [unverified]. | Nov 2026 run, updated 2026-12-01 | 15 targets, 110,529 requests, 6 scraping APIs. Cloudflare page uses one target (Indeed). DataDome page: 7 APIs (Sep 2026). | Cloudflare: Scrapfly 99%, Firecrawl 98%, WebScrapingAPI 52%, Scrapingdog 44%, ScraperAPI 39%, ZenRows 0%. All-target average: Scrapfly 97%, Firecrawl 82%. | https://scrapeway.com/anti-bot-services/cloudflare ; https://scrapeway.com/methodology [blog] |
| String benchmark | VENDOR (String competes and ranks itself first) | Oct 2026 | 17 APIs, 100 hard sites, 500 requests in the run. Akamai 20 sites. | Akamai average 64.8%, DataDome 68.7%, Cloudflare 70.8% (as relayed by search summary). | https://usestring.ai/benchmark [blog; page not read in detail] |
| ScrapeOps open-source browser benchmark | VENDOR-adjacent (proxy seller) | Rolling 30 days to 2026-12-02 | 15 browsers, 10 sites, 5 detector pages, 15 fingerprint tests, residential proxy | Lightpanda 43.9 overall. Per-site rates in 4.2. | https://scrapeops.io/web-scraping-tools/lightpanda/ [blog] |
| Ujeebu 13-browser test | VENDOR | 2026-11-19 | 13 tools, about 40 loads each, public test pages, one VM | Camoufox cleanest (rebrowser 0 flags, CreepJS 0%). Stock Chrome 100% headless. | https://ujeebu.com/blog/new-headless-browsers-for-scraping-and-ai-agents [blog] |
| Anti-detect benchmark (I. Paterson) | INDEPENDENT individual (single author, repo with data) | May 2026 | 7 tools, 31 Cloudflare-related targets, 3 runs, 651 verdicts, ONE residential IP, one night | OK of 31: nodriver 28, CloakBrowser 26, curl_cffi 26, Patchright 25, Camoufox 25, stock Chromium 24, rebrowser 24. Blocked: nodriver 0, curl_cffi 2, stock 5. Rotating proxies reversed order in another repo. | https://dev.to/ianlpaterson/anti-detect-browser-benchmark-2026-7-stealth-tools-31-cloudflare-targets-651-verdicts-4361 [blog] |
| Stealth browser survey (botforensics) | INDEPENDENT (says unpaid, trial credit only) | 2026-04-23 | 11 hosted browser services, one page load each, rule hits | Bright Data 3 rule hits best. Anchor 17 worst. | https://incoherency.co.uk/blog/stories/stealth-browser-survey-april-2026.html [blog] |
| Blood Browser Stealth protected-site test | VENDOR (Undetected Labs) | Dec 2026 | 12 sites, 1 page each, 2 runs | 6 of 12 for stock and fork. | https://news.sulat.com/2026/12/28/blood-browser-stealth/ [blog] |
| FP-Inconsistent | INDEPENDENT academic (UC Davis) | 2024, rev 2025 | Honey site with DataDome and BotD, 20 bot services, about 500,000 requests | Evasion 52.93% vs DataDome, 44.56% vs BotD. | https://arxiv.org/abs/2406.07647 [paper] |
| Detecting Bot Detection | INDEPENDENT academic | 2026-06 | 10,000 sites, 4 browser configs, 40K visits | Headless Chromium 15% soft block. Cloudflare 37%, Akamai 26%. | https://arxiv.org/abs/2606.14525 [paper] |
| Web-agent honeysite study | INDEPENDENT academic | 2026-06 | 9 honeypots, 6 LLM web agents | All agents distinguishable. Stealth often hurts. | https://arxiv.org/abs/2606.30119 [paper] |
| DarkAgent | Academic, attacker-side | 2026-11 | Third-party stealth benchmark | 89% page access. Timing still a signal. | https://arxiv.org/abs/2611.31962 [paper] |
| Cloudflare Radar | VENDOR, own network | 2026-12-16 | All Cloudflare traffic | Bots about 3 in 5 HTML requests. | https://blog.cloudflare.com/radar-2026-year-in-review/ [blog] |
| TollBit State of the Bots H1 2026 | VENDOR | 2026-H1 | Publisher sites in its network | 15% fetchers on disallowed URLs. ChatGPT-User 54%. | secondary: https://ppc.land/15-of-ai-page-fetchers-in-europe-reached-disallowed-urls-tollbit-finds/ [unverified] |

Reading notes:

- Scraping-API rank tables (Scrapeway, String) measure paid unblocker services, not your own engine. They show that the best services reach 97 to 99% on Cloudflare targets in Nov 2026 and that the average service is far lower. [blog] URLs above.
- The only INDEPENDENT head-to-head with an HTTP-only impersonation client is the Paterson run. curl_cffi matched a patched Chromium fork (26 of 31). It is one IP, one night. [blog]
- Chrome launched by a framework differs from Chrome launched plainly. Protocol-level traces change outcomes. [blog] Paterson URL.
- No benchmark found that runs a from-scratch engine against Cloudflare Turnstile at scale with a stated sample size. Only Lightpanda issue reports and the ScrapeOps and Ujeebu pages exist.

---

## 6. Legal and ethical constraints (as of 2026-12-28)

Not legal advice. Source quality is marked. Many rulings are known to me only through law-firm notes or news.

### 6.1 Standards and signals

| Item | Status and date | Tag and source |
|---|---|---|
| RFC 9309 Robots Exclusion Protocol | Standards Track, Sept 2022. 4xx on robots.txt means crawler MAY access all. 5xx or network error means MUST assume complete disallow. Follow at least 5 redirects. Cache SHOULD NOT exceed 24 hours unless unreachable. Parse at least 500 KiB. "Not a form of access authorization." | [read-docs] https://www.rfc-editor.org/rfc/rfc9309.txt |
| RFC 9421 HTTP Message Signatures | Standards Track, Feb 2024. Basis of Web Bot Auth. | [read-docs] https://www.rfc-editor.org/rfc/rfc9421.txt |
| IETF Web Bot Auth WG | Chartered. Milestones for the standards documents were Apr 2026 and the BCP Aug 2026. Both dates passed. Datatracker lists `draft-ietf-webbotauth-httpsig-protocol-01` (2026-10-29) as the active WG document. Older Meunier architecture and directory drafts show state Replaced. No RFC yet. | [read-docs] https://datatracker.ietf.org/wg/webbotauth/about/ ; datatracker API query |
| IETF AIPREF WG vocabulary | `draft-ietf-aipref-vocab-09`, 2026-12-14. State: WG Document. Categories `train-ai`, `ai-use`, `search`. Text says it does not reflect WG consensus. Charter milestone Aug 2026 missed. | [read-docs] https://www.ietf.org/archive/id/draft-ietf-aipref-vocab-09.txt |
| IETF AIPREF attachment | `draft-ietf-aipref-attach-05`, 2026-08-19. Adds `Content-Usage` HTTP header and a `Content-Usage` robots.txt rule. Updates RFC 9309 if approved. State: WG Document. | [read-docs] https://www.ietf.org/archive/id/draft-ietf-aipref-attach-05.txt |
| AIPREF charter exclusions | Out of scope: technical enforcement, authenticating crawlers, registries, audit. | [read-docs] https://datatracker.ietf.org/wg/aipref/about/ |
| llms.txt | Not an IETF or W3C standard. Reported log studies find AI crawlers rarely fetch it (Ahrefs study of 137,210 domains, 97% of files got zero AI-crawler hits, as relayed). Google reportedly said Search does not use it. | [blog] https://dev.to/leomarchetti/almost-half-of-ai-cited-sites-have-an-llmstxt-crawlers-barely-read-it-559e ; [unverified] primary report not read |
| ai.txt | Not a standard. EDPB text still names "robots.txt or ai.txt files" as signals of opposition to scraping. | [read-docs] EDPB Guidelines 03/2026 (see 6.4) |
| TDMRep / other machine-readable reservations | Not researched in primary sources. | gap |

### 6.2 Cloudflare as de facto policy layer

See section 3.5. Key facts for a crawler product:

- Default block for AI crawlers on new Cloudflare domains since 2025-07-01. [blog, VENDOR] https://blog.cloudflare.com/content-independence-day-no-ai-crawl-without-compensation/
- Pay per crawl is still closed beta on 2026-07-28. 402 plus price headers. Needs Web Bot Auth registration. [read-docs, VENDOR] https://developers.cloudflare.com/ai-crawl-control/features/pay-per-crawl/what-is-pay-per-crawl/
- WAF or Bot Management blocks override pay per crawl's "charge". [read-docs, VENDOR] same URL
- Verified bots are re-scored on robots.txt compliance and on reaction to 429. [blog, VENDOR] https://blog.cloudflare.com/verified-bots-accountability/
- Bot Preference Sync writes a robots.txt from zone settings (Search, Agent, Training) for all plans. [blog, VENDOR] https://blog.cloudflare.com/bot-preference-sync/
- Free plan detects AI crawlers by user-agent string only. Paid plans add detection IDs. [read-docs, VENDOR] https://developers.cloudflare.com/ai-crawl-control/features/manage-ai-crawlers/

### 6.3 US case law

| Case | Date | Holding or status | Tag and source |
|---|---|---|---|
| Van Buren v. United States | SCOTUS, June 2021 | CFAA "gates up or down" inquiry. Using valid access for an improper purpose is not "exceeds authorized access". | [read-source] https://www.supremecourt.gov/opinions/20pdf/19-783_k53l.pdf (date from memory) |
| hiQ v. LinkedIn (9th Cir.) | 2022-04-18 | On remand after Van Buren, the panel kept the injunction. Public pages have no "gates", so "without authorization" does not apply to public sites. Preliminary injunction posture only. | [read-source] https://cdn.ca9.uscourts.gov/datastore/opinions/2022/04/18/17-16783.pdf |
| hiQ v. LinkedIn (N.D. Cal.) | 2022-11-04, then Dec 2022 | Partial summary judgment: User Agreement bans on scraping and fake accounts enforceable in contract. Consent judgment and permanent injunction, $500,000, destroy data and code. | [blog] https://newmedialaw.proskauer.com/2022/12/08/hiq-and-linkedin-reach-proposed-settlement-in-landmark-scraping-case/ |
| Meta v. Bright Data | 2024-01-23 (Judge Chen) | Summary judgment for Bright Data on contract. Meta's terms do not bar logged-off scraping of public data. Terms lapse after account closure. | [blog] https://blog.ericgoldman.org/archives/2024/01/game-on-bright-data-scores-major-victory-in-web-scraping-dispute-with-meta-guest-blog-post.htm |
| X Corp v. Bright Data | May 2024 (N.D. Cal.) | Scraping claims dismissed, largely as preempted by Copyright Act. Later history unclear. No appeal found. | [blog] https://www.zyte.com/blog/bright-data-x-lawsuit/ ; later status [unverified] |
| Reddit v. Anthropic | Remanded to California state court, order about 2026-03-28 | State contract and tort claims not preempted. Includes claims on User Agreement access terms and statements about robots.txt. Merits open. | [blog] https://www.courthousenews.com/reddit-privacy-case-against-anthropic-kicked-back-to-state-court/ (headline only; detail from search summaries) [unverified detail] |
| Google v. SerpApi (N.D. Cal., 4:25-cv-10826-YGR) | Order Dkt 42 filed 2026-07-20 | Motion to dismiss granted with leave to amend. Court agreed Google did not allege SearchGuard was implemented "with the authority of the copyright owner" (17 U.S.C. 1201(a)(3)(B), Blizzard 9th Cir. 2010). Court rejected the argument that SearchGuard must be tailored to copyrighted parts. | [read-source] https://storage.ghost.io/c/a5/00/a5004977-0dd2-4bcd-9292-dd0e05d4c59e/content/files/2026/07/Order-Granting-Motion-to-Dismiss---Google-v.-SerpApi.pdf |
| Google v. SerpApi (later) | 2026-11-09 second dismissal with leave. 2026-12-17 Google voluntarily dismissed without prejudice. | [blog] https://searchengineland.com/google-drops-lawsuit-against-serpapi-504645 ; https://ppc.land/google-drops-its-serpapi-lawsuit-after-363-days-and-two-dismissals/ (via search; not opened) |
| Reddit v. SerpApi, Oxylabs, AWMProxy, Perplexity (S.D.N.Y., 1:25-cv-08736-PAE) | Opinion Dkt 104, 63 pages, filed 2026-07-31 (docket confirmed) | As summarised by a law blog: SearchGuard plausibly an access control under 1201(a). Claims survive against SerpApi (1201(a)(1)(A), 1201(a)(2), civil conspiracy) and Perplexity (1201(a)(1)(A), civil conspiracy). 1201(b)(1) and NY unjust enrichment and unfair competition dismissed as preempted. Oxylabs motion to dismiss was briefed (Dkt 96, 114, 124). Claim of a December ruling against Oxylabs is from a news site only. | [read-source: docket] https://storage.courtlistener.com/recap/gov.uscourts.nysd.651592/ ; [blog] https://crawlpilot.tech/blog/reddit-v-serpapi-perplexity-dmca-ruling |
| Amazon v. Perplexity (Comet agent) | N.D. Cal. preliminary injunction 2026-03-09. 9th Cir. vacated 2026-08-04 (No. 26-1444). | 9th Cir.: "the user who accessed Amazon's computers", not Perplexity, as the agent ran through the user's machine. Leaves open contract and tort claims and agents that talk to servers directly. District court later (2026-11-30) dismissed CFAA claim for the desktop browser and kept it for iPhone and iPad (search summary only). | [blog] https://www.cooley.com/news/insight/2026/2026-08-06-ninth-circuit-rules-on-ai-agent-access-to-third-party-websites-under-cfaa ; later order [unverified] |

Patterns from the cases:

1. Public-page scraping with no login is weak ground for CFAA (hiQ, Van Buren reading). [read-source]
2. Contract still bites when an account or login exists (hiQ N.D. Cal., Reddit v. Anthropic). Logged-off public scraping was not bound by Meta's terms. [blog]
3. DMCA 1201 is the live theory against anti-bot circumvention. One court (S.D.N.Y.) let it proceed on the pleadings. Another (N.D. Cal.) dismissed on the "authority of the copyright owner" element. Pleading-stage rulings only. [read-source, blog]
4. Using a service that circumvents can create liability for the customer, as pleaded against Perplexity. [blog]
5. A server-side crawler that connects directly is different from an agent that routes through a user's own browser (Amazon v. Perplexity reasoning). A hosted blood-pool crawler is the first kind. [inference from blog]

### 6.4 EU, UK and data protection

| Item | Date and status | Tag and source |
|---|---|---|
| DSM Directive Art. 4 TDM exception with machine-readable reservation | In force since 2019. The reservation must be "appropriate" and machine-readable for online content. | [read-docs] quoted in GPAI Code of Practice, https://code-of-practice.ai/?section=copyright |
| EU AI Act GPAI Code of Practice (copyright chapter) | Final 2025-07-10. Measure 1.2: do not circumvent effective technological measures, respect paywalls, exclude sites recognised as persistently infringing. Measure 1.3: use crawlers that read and follow robots.txt per RFC 9309 and other machine-readable protocols, and publish crawler information. | [read-docs] https://code-of-practice.ai/?section=copyright |
| AI Act GPAI duties | Applied from 2025-08-02. Enforcement powers from 2026-08-02. | [blog] https://www.skadden.com/insights/publications/2025/08/eus-general-purpose-ai-obligations ; enforcement date [unverified] |
| LAION v. Kneschke | LG Hamburg 2024-09-27. OLG Hamburg 2025-12-10 (5 U 104/24) dismissed the appeal. Reservation was not proven machine-readable in 2021. Commentary splits on natural-language reservations. | [blog] https://www.insidetechlaw.com/blog/2025/12/machine-readable-opt-outs-and-ai-training-hamburg-court-clarifies-copyright-exceptions |
| CJEU Like Company v Google (C-250/25) | AG Szpunar opinion 2026-11-03. Judgment pending. AG view: training generally falls in the TDM exception. Chatbot output can infringe. | [blog] https://blogs.law.ox.ac.uk/oblb/blog-post/2026/11/first-ai-opinion-and-bargaining-position-it-assumes-company-v-google-c-25025 [unverified, search summary] |
| EDPB Opinion 28/2024 | 2024-12-18. Personal data in AI models. | [read-docs] https://www.edpb.europa.eu/our-work-tools/our-documents/opinion-board-art-64/opinion-282024-certain-data-protection-aspects_en |
| EDPB Guidelines 03/2026 on web scraping for generative AI | Adopted 2026-07-07. Version 1.0 for consultation. Legitimate interest is the main basis. "The absence or non-applicability of a robots.txt file ... does not amount to consent." robots.txt, ai.txt, CAPTCHA and login walls reduce what data subjects can reasonably expect. Exclude sites that oppose scraping. Filter personal data at collection. | [read-source] https://www.edpb.europa.eu/documents/guidelines/guidelines-032026-on-web-scraping-in-the-context-of-generative-ai_en (PDF read: https://privacygdpr.it/wp-content/uploads/edpb_guidelines_2020603_webscraping_v1_en_0.pdf) |
| EDPB scope note | Scope is training generative AI. A crawler that does not train models is outside the exact text. The principles still apply to personal data processing generally. | [inference] |
| ICO (UK) | Legitimate interests is the only likely basis for web-scraped training data. High-risk, "invisible" processing. Jan 2025 consultation outcome. | [blog] https://ico.org.uk/about-the-ico/what-we-do/our-work-on-artificial-intelligence/response-to-the-consultation-series-on-generative-ai/the-lawful-basis-for-web-scraping-to-train-generative-ai-models/ (page needs JS; via search summary) |

### 6.5 Terms of service

- Enforceability depends on assent. Logged-in users bound by terms lost on scraping contract claims (hiQ). Logged-off public scraping was not bound by Meta's terms (Meta v. Bright Data). [blog] see 6.3.
- The Ninth Circuit in Amazon v. Perplexity left contract and tort theories open for agents. [blog] Cooley URL above.
- Reddit v. Anthropic is the live test of breach-of-terms plus misstatement about robots.txt in state court. [blog, unverified detail]

### 6.6 What the evidence says a crawler PRODUCT must honour by default

This is a list of constraints taken from the sources, not a design.

| Constraint | Evidence |
|---|---|
| Read and follow robots.txt per RFC 9309 including the 5xx rule, redirects, 24 hour cache. | [read-docs] RFC 9309. Lightpanda #3156 and #5270 show harm from "default allow" and timeout bugs. |
| Robots.txt on by default, not opt-in. | Lightpanda #3156, #3234 (harm to site owners). EU Code of Practice Measure 1.3. |
| Identifiable user agent with a way to contact the operator, and a verifiable identity where the site supports it. | Cloudflare verified bots and signed agents (Web Bot Auth). Perplexity delisting for undeclared crawlers. [blog, VENDOR] |
| Do not rotate IPs or UAs to evade a block that the site owner set. | Cloudflare Perplexity post; Haskell report (225 countries, residential pattern). [blog, issue] |
| Honour HTTP 429 and `Retry-After`, with per-host rate limits. | Cloudflare scores verified bots on this. [blog, VENDOR] https://blog.cloudflare.com/verified-bots-accountability/ |
| Do not circumvent access controls (anti-bot challenges, paywalls). | EU Code Measure 1.2. Reddit v. SerpApi (1201 claim survived pleading). Google v. SerpApi (dismissed on pleading, then dropped). Pleading-stage law is unsettled. |
| Honour machine-readable reservations beyond robots.txt where they exist. | EU Code Measure 1.3 ("other appropriate machine-readable protocols"). `Content-Usage` draft is not final. |
| Treat personal data in crawled pages as regulated. Filter and minimise. | EDPB Guidelines 03/2026 (training scope). |
| Offer a site-owner opt-out and a contact route. | Code of Practice Measure 1.3(4): publish crawler details and a way to be notified of updates. |
| Do not claim Chrome identity from a non-Chrome engine. | Mismatch is a stronger signal than honesty ([blog, VENDOR] ujeebu); the product's own legal exposure rises with deliberate evasion (Reddit v. SerpApi). [inference] |

---

## 7. Gaps / not found

1. Akamai Bot Manager and HUMAN technical internals: no primary doc found. Only 2017 Akamai H2 research and vendor marketing.
2. DataDome blog posts: pages need JavaScript. I read them only through search snippets. Claims are [unverified].
3. QUIC and HTTP/3 fingerprint block rates: no independent evidence. Only vendor guides and the lexiforest "perk" proposal.
4. Effect of the 3 to 7 version lag of impersonation tools on real block rates: no study found.
5. Block rates for any from-scratch engine against Cloudflare Turnstile with a stated sample: not found. Only issue reports (#1869, Ladybird) and two vendor-adjacent pages.
6. Whether Blood Browser upstream passes Turnstile: no test found. The reviewer's and maker's data cover the fork and public test pages.
7. Scrapeway ownership and exact per-target sample sizes: not stated on the pages I read.
8. Reddit v. Anthropic: remand details, and the claim of narrowing to 3 of 5 claims, only from news snippets.
9. Reddit v. SerpApi Dec 2026 ruling on Oxylabs: claim from one news site. Not found in docket text I could read. Opinion Dkt 104 text not extracted (PDF font encoding), so its summary relies on a law blog.
10. Amazon v. Perplexity: 9th Circuit opinion PDF and the 2026-11-30 district order were not extractable. Summary relies on a Cooley alert and search summaries. Docket number 26-1444 is from search.
11. Google v. SerpApi second order (2026-11-09) and the voluntary dismissal (2026-12-17): news only.
12. Cloudflare 2026-09-15 default change and "Precursor" product: not found on a Cloudflare primary page.
13. Google's Web Bot Auth experiment: SEJ article not opened.
14. TollBit and Ahrefs primary reports (llms.txt and robots.txt bypass statistics): not found. Secondary only.
15. TDMRep, ai.txt (Spawning) and `noai` meta tags: not researched.
16. EU Digital Omnibus effects on GPAI and GDPR: sources conflict. Not resolved.
17. uTLS Chrome profile coverage and wreq-util profile list: not enumerated.
18. Behavioural-signal weight per vendor (mouse, scroll, timing): only academic papers, no vendor numbers. A claim that over 98% of agentic browser requests have no mouse movement came from a vendor blog I did not verify.
19. Hosted-agent use cases (user's browser relays traffic) versus server-side crawlers: only one appellate opinion (Amazon v. Perplexity), at preliminary-injunction stage.
20. No UK or other non-EU/US case law on scraping beyond the ICO note.


---

# Part E/F. Resource accounting and Chrome pooling


Written 2026-12-28. Research only. No design.
Scope: part E (resource accounting and autoscaling for browser workloads) and part F (Chrome pooling pitfalls).
This section extends reports 04 (Crawlee A4 and D) and 06 (sections 4, 5, 7). It does not repeat them.

Tags: `[read-source]` I read code in a clone (HEAD date given). `[read-docs]` vendor or project docs I fetched.
`[issue]` issue, PR, or forum thread. `[blog]` blog or forum post. `[paper]` paper. `[unverified]` not confirmed.
Number origin: VENDOR (seller of the product, or the project measuring itself) or INDEPENDENT (third party with no stake in the tool).
Source clones read: Crawlee `1e2b823` (2026-12-28), Crawl4AI `ae5bf84` (2026-12-24), Puppeteer `149e5da` (2026-12-28),
Playwright `854ed01` (2026-12-27), River `33eb4bc` (2026-12-24), scrapy-playwright `dd0fd45` (2026-12-08),
puppeteer-cluster `79a906b` (2025-11-13, stale).

## 0. Headline findings (all backed below)

1. No browser crawler I read uses PSS or PSI. Crawlee sums RSS of the process tree (`ps`). Crawl4AI reads system-wide `psutil.virtual_memory()`. scrapy-playwright sums RSS of Chromium children. `[read-source]`
2. Crawl4AI's memory gate is not cgroup aware. In a container with a memory limit below host RAM it reads the host. `[read-source]` (grep for `cgroup` in the package returned nothing)
3. Playwright adds `--no-sandbox` by default. Chromium runs without its sandbox unless you pass `chromiumSandbox: true`. `[read-source]`
4. Both Puppeteer and Playwright add `--disable-dev-shm-usage` by default. The 64 MB `/dev/shm` crash is mostly hidden for them, and the cost moves to `/tmp`. No benchmark of that cost exists. `[read-source]`
5. A zombie Chrome leak is small per launch and fatal later. Two `chrome_crashpad_handler` zombies per Puppeteer launch hit `pids.max = 498` after about 242 launches (17 days of outage). `[issue]`
6. Kubernetes PSI metrics are GA in v1.36 (2026-05-12). Kubernetes itself does not use PSI to scale or evict. A PSI node condition (KEP-5394) is only alpha in v1.36. `[read-docs]`
7. `memory.high` never calls the OOM killer. The kernel doc says an external monitor must act. Kubernetes Memory QoS reached beta in v1.37 but now defaults to no throttling. `[read-docs]`
8. A fresh context per page held PSS flat at 303 to 336 MiB over 1,000 pages. One reused page per worker reached 906 MiB at 400 pages. One independent measurement, one machine. `[blog]`

## E1. How the current crawlers measure memory and react

| Tool | Memory signal | Probe cost and rate | Cgroup aware | Action when high | Source |
|---|---|---|---|---|---|
| Crawlee 4.x `ConcurrencySystem` | RSS sum of main process plus children (`ps -A -o ppid,pid,stat,rss,comm`); system or cgroup total from `memory.current` minus `inactive_file` | One `ps` spawn per `SYSTEM_INFO` event, every 1000 ms | Yes (cgroup v1 and v2) | Lowers desired concurrency 5% per tick. No kill. Warning only. Gate `maxUsedRatio` 0.9, `overloadedRatio` 0.2 | `[read-source]` autoscaling/memory-load-signal.ts, core/system-info/ps-tree.ts. Verified again at HEAD. No `pressure`, `psi`, `pss`, or `smaps` string in these paths. |
| Crawl4AI `MemoryAdaptiveDispatcher` | `100 * (total - available) / total` from `psutil.virtual_memory()` (macOS adds `vm_stat` free, inactive, speculative, purgeable) | `check_interval` 1.0 s | No (`grep cgroup` empty) | Enters "pressure mode" at 90%. Stops taking new tasks. Leaves mode at 85%. 95% only sets a monitor label. Raises `MemoryError` after `memory_wait_timeout` 600 s | `[read-source]` async_dispatcher.py lines 148-215; utils.py `get_true_memory_usage_percent` |
| Crawl4AI per-task memory | RSS of the Python process only (`psutil.Process().memory_info().rss`) | Once per task | n/a | Reported in results. Does not include Chrome. | `[read-source]` async_dispatcher.py lines 270-272 |
| Crawl4AI `max_session_permit` | Count, default 20 | n/a | n/a | Hard cap of parallel sessions | `[read-source]` |
| scrapy-playwright `ScrapyPlaywrightMemoryUsageExtension` | RSS sum over Playwright driver and all descendants (`psutil`) added to Scrapy's own | On Scrapy's memusage interval | No | Scrapy's own warning and close thresholds. The stock extension misses browser memory. | `[read-source]` memusage.py; `[read-docs]` README (via search) |
| puppeteer-cluster | `SystemMonitor`: CPU and `os` memory percent for display only (`monitor: true`) | 500 ms display tick | No | None. Admission is `maxConcurrency` and `workerCreationDelay` only | `[read-source]` Cluster.ts lines 98-130, 360-376, SystemMonitor.ts |
| Browserless (docker) | CPU and memory percent when `HEALTH=true`; `/pressure` endpoint | Per request | Unknown | Rejects over `MAX_CPU_PERCENT` and `MAX_MEMORY_PERCENT`. Defaults 99. Plus `CONCURRENT` 10 and `QUEUED` 10, then 429. Session `TIMEOUT` 30000 ms | `[read-docs]` docs.browserless.io/docker/config (VENDOR) |

Notes.
- Crawlee, Crawl4AI and scrapy-playwright all react after the number is high. None kills a browser when memory is critical. Crawlee and Crawl4AI only stop adding work. `[read-source]`
- Crawlee Discussion 2308 maintainer stance (from report 04): no automatic memory management beyond retire-after-N-pages. `[issue]`
- Apify's own "Target closed" guide says very hungry pages "can still occasionally cause sudden memory spikes" and you may have to cut `maxConcurrency` by hand. This admits the sampled signal can be too slow. `[read-docs]` docs.apify.com/academy/node-js/how_to_fix_target-closed (VENDOR)

## E2. Which signal predicts Chrome OOM? (RSS, PSS, memory.current, PSI)

I found no published study that predicts Chrome OOM kills from one signal. The table states what each signal measures and what is documented.

| Signal | What it measures | Chrome-specific caveat | Cost and numbers | Origin and tag |
|---|---|---|---|---|
| Sum of RSS | Resident pages per process, summed | Counts shared pages once per process. Overstates. The curlshot author says so in his own harness. | `ps` spawn per second in Crawlee | `[blog]` INDEPENDENT; `[read-source]` |
| PSS | Resident pages divided by number of sharers | Additive over processes. Chromium doc: "context dependent", e.g. opening more tabs lowers PSS of older tabs. Chromium also counts each anonymous shared region toward exactly one process. | Reading `smaps` 1000 times: 29.46 s real. `smaps_rollup`: 4.39 s (about 7x less; Android measured 12x on `system_server`). Linux 4.14. | `[read-docs]` Chromium key_concepts.md (VENDOR: Google); kernel commit 493b0e9d via search `[unverified]` for exact quote |
| cgroup `memory.current` | All charged memory: anon, page cache, kernel, tmpfs/shmem | Includes `/dev/shm` and memory-backed `emptyDir` pages. A Chrome with big shm can near the limit while RSS looks modest. | One file read | `[read-docs]` kernel cgroup-v2; shmem charge from search `[blog]` |
| Working set (`current - inactive_file`) | What the kubelet and Crawlee use as "used" | Excludes reclaimable file cache. Shmem stays in. | One or two file reads | `[read-source]` Crawlee cgroup.ts (report 04); `[read-docs]` kubelet eviction (report 06) |
| `memory.events` `high`, `max`, `oom`, `oom_kill` | Counters of limit hits and kills | Lags: counts after the event. `oom_kill` tells you a kill happened. K8s sets `memory.oom.group`, so one kill takes the whole container (Kubernetes 1.28 claim from a single blog). | Cheap | `[read-docs]` kernel; 1.28 `[unverified]` |
| PSI `memory.pressure` (some, full) | Share of wall time tasks stalled for memory, averages over 10, 60, 300 s; cumulative total | Detects reclaim stall before kill. Does not say which browser is guilty. | Google SIG Node: kernel PSI overhead 0.037 to 0.125 core on a 4-core node under an 80-pod load (0.925% to 3.125%), one spike 5.6% | `[read-docs]` kubernetes.io 2026-05-12 (VENDOR: SIG Node, Google author) |

Facts about the kernel path to a Chrome kill.
- When usage reaches `memory.max`, the kernel reclaims first. The cgroup OOM killer runs only if reclaim fails. `[read-docs]` cgroup-v2 (via search summary of the cgroup doc; I read the `memory.high` text directly).
- `memory.high`: "Going over the high limit never invokes the OOM killer and under extreme conditions the limit may be breached. The high limit should be used in scenarios where an external process monitors the limited cgroup." `[read-source]` cgroup-v2.rst (file in my clone)
- Chromium's own Linux memory pressure monitor read `/proc/meminfo` and ignored cgroup limits (2018 chromium-dev thread). I could not open the current file (it moved). `[issue]`, current state `[unverified]`.
- Chrome renderers are the usual OOM victims under pressure on ChromeOS design doc. `[read-docs]` (via search) Chromium OS OOM design.
- Playwright error text on a dead renderer: `Target crashed`. On a dead browser: `Target page, context or browser has been closed`. Neither says "OOM". An exit code 137 hints at SIGKILL only. `[read-source]` playwright-core/src/server/errors.ts lines 38 and 62; `[blog]` for 137.

Measured Chrome numbers I could verify are in section F5. Use PSS to compare browsers. Use `memory.current` and `memory.events` to find the kill edge. Use PSI for lead time. This is my reading of the documents. No source tests it. `[unverified]`

## E3. PSI, oomd, systemd-oomd, earlyoom, nohang, Senpai

| Item | Fact | Origin | Tag and URL |
|---|---|---|---|
| Kernel PSI doc | Triggers: window 500 ms to 10 s, so poll interval 50 ms to 1 s. Unprivileged users: window must be a multiple of 2 s. Events rate limited to one per window. Example: 150 ms stall in 1 s window | Kernel (neutral) | `[read-source]` Documentation/accounting/psi.rst |
| Kubernetes PSI | Alpha 1.33, beta 1.34, GA 1.36 (2026-05-12). Needs kernel 4.20, cgroup v2, `CONFIG_PSI=y`, no `psi=0`. On GA, kubelet no longer emits fake zero values when kernel has `psi=0`. Exposed at node, pod, container in Summary API and `/metrics/cadvisor`. Not on Windows. | VENDOR (Kubernetes SIG Node) | `[read-docs]` kubernetes.io/blog/2026/05/12/kubernetes-v1-36-psi-metrics-ga/ |
| Kubernetes does not act on PSI | KEP-4205 says the metrics are for monitoring. KEP-5394 "PSI based Node Conditions" is only alpha in v1.36. | VENDOR | `[read-docs]` kubernetes.dev/resources/keps/5394/ (KEP-4205 quote via search summary `[unverified]`) |
| PSI vs utilization | On a 2-CPU node, same 2001m CPU use gave CPU pressure 0.33% (one pod) and 99.63% (three pods). A pod with 500m limit and idle node showed 75.23% `some`. Author: "I wouldn't pick a universal PSI threshold." | INDEPENDENT (blog on kubernetes.io by an engineer, kind cluster v1.36.1) | `[blog]` kubernetes.io/blog/2026/12/01/using-psi-to-diagnose-kubernetes-resource-contention/ |
| systemd-oomd defaults | `DefaultMemoryPressureLimit=60%`, `DefaultMemoryPressureDurationSec=30s`, `SwapUsedLimit=90%`. Window is 10 s. It kills a whole cgroup with SIGKILL. | systemd (neutral) | `[read-docs]` freedesktop.org systemd 257 oomd.conf |
| systemd-oomd on browsers | Fedora desktop reports: oomd killed Chrome (432 processes in one unit logged on test day) and "very aggressive" kills. One bug cites 50% for 20 s, another 10% for 10 s. They conflict by release. Ubuntu list: browsers discard tabs themselves. | INDEPENDENT users | `[issue]` bugzilla.redhat.com/show_bug.cgi?id=1941170 (summary via search) |
| Meta oomd (2018) | Userspace OOM killer. Kernel killer "kicks in too late" and can livelock. PSI "barometer of impending resource shortage" but "alone insufficient". Claim: "30-minute livelocks completely disappear". No threshold numbers in the post. | VENDOR (Meta, fleet) | `[blog]` engineering.fb.com/production-engineering/oomd/ (read in full) |
| Gitaly (GitLab) | Plan to add a PSI watcher: 3-part check from oomd (60 s sustained over threshold, 10 s elevated, not recovering) and emit backoff events. Issue edited 2026-02-18. Shows PSI as a backpressure signal in a real service. | INDEPENDENT | `[issue]` gitlab.com/gitlab-org/gitaly/-/issues/7078 |
| TMO / Senpai paper (ASPLOS 2022) | Senpai changes `memory.high` by PSI. Production: pressure target 0.1%, `reclaim_ratio` 0.0005, step every 6 s, max step 1% of workload size. Savings 20-32% of memory fleet wide (7-19% from apps). PSI chosen over RSS and promotion rate because RSS "does not capture the impact of memory ... on application performance". It adds IO PSI because memory PSI alone misses some effects. | VENDOR (Meta, millions of servers) | `[paper]` pdl.cmu.edu/PDL-FTP/NVM/tmo_asplos22.pdf (text extracted from PDF; fetch of the URL timed out, I used par.nsf.gov/servlets/purl/10332477) |
| Senpai doc | "does not work on rotating hard disks". Backs off when PSI rises. | VENDOR | `[read-docs]` facebookmicrosites.github.io/resctl-demo-website/.../senpai |
| earlyoom | Triggers on free memory and swap, default both under 10%, SIGTERM then SIGKILL at half. Checks up to 10 times per second. `--prefer`/`--avoid` regex (README example: `--prefer '(^|/)(java|chromium)$'`). No PSI. | Project (neutral) | `[read-docs]` github.com/rfjakob/earlyoom README |
| nohang | Like earlyoom plus optional PSI. Vanilla config has PSI checking off. Warns that kernels without `CONFIG_CGROUP_CPUACCT` (linux-ck) give wrong PSI. Needs Linux 4.20. | Project (neutral) | `[read-docs]` github.com/hakavlad/nohang README |
| Kill unit matters | oomd and systemd-oomd kill a whole cgroup. A pool that wants "one bad browser, not the pool" needs one cgroup (or scope) per browser. | Reasoned from the two docs | `[unverified]` as a design conclusion |

## E4. memory.high, Memory QoS, VPA, Autopilot

| Item | Fact | Origin | Tag and URL |
|---|---|---|---|
| Memory QoS | Alpha 1.22, tiered reservation in 1.36, beta and on by default in 1.37 (2026-09-14). In 1.37 `memoryThrottlingFactor` default changed from 0.9 to `null`, so no `memory.high` is written unless you set it. Reason given: automatic `memory.high` could throttle workloads that ran fine before. | VENDOR (Kubernetes) | `[read-docs]` kubernetes.io/blog/2026/09/14/kubernetes-v1-37-memory-qos-graduates-to-beta/ |
| Kernel caveat | Kernels before 5.9 may livelock under `memory.high` throttling (v1.36 blog, via search) | VENDOR | `[read-docs]` kubernetes.io/blog/2026/04/29/... `[unverified]` quote |
| In-place resize | GA in 1.35. Memory limit decrease allowed, "best effort" to avoid OOM, no guarantee. VPA `InPlaceOrRecreate` is beta (official blog). Some third-party posts say GA and conflict. | VENDOR | `[read-docs]` kubernetes.io/blog/2025/12/19/kubernetes-v1-35-in-place-pod-resize-ga |
| Per-pod PID limit | New in v1.38 (2026-12-23), alpha: `spec.resources.limits.pids`. Example 512, and 256 for agent sandboxes and CI runners. Node `podPidsLimit` is the ceiling. | VENDOR | `[read-docs]` kubernetes.io/blog/2026/12/23/kubernetes-v1-38-per-pod-pid-limits/ |
| Google Autopilot (EuroSys 2020) | Autopiloted jobs: 23% slack vs 46% manual. Jobs severely hit by OOM cut by 10x. Memory signal = per-task peak in each 5 minute window, not mean. Moving-window recommender vs ML recommender. Autopilot switches all its jobs to soft RAM limits, and the authors note that by itself may cut OOMs. Over 48% of fleet usage at paper time. | VENDOR (Google, internal fleet, observational, not randomized) | `[paper]` research.google/pubs/pub49174/; PDF text read |
| Autopilot OOM repeat | ML recommender: 46% of OOM jobs OOM exactly once, 80% within 4 days; moving-window: 28% and 21 days | VENDOR | `[paper]` same PDF |
| Alibaba YARN trace | Tasks' peak memory use never exceeded 80% (cited in Autopilot) | INDEPENDENT (cited) | `[paper]` via Autopilot |

Reading: Google's own evidence for memory is "set the limit from per-task peak, soft limit, with history". It is vertical sizing. It is not a live admission signal.

## E5. HPA, KEDA, VPA for browser pools

| Item | Fact | Origin | Tag and URL |
|---|---|---|---|
| HPA algorithm | `desired = ceil(current * currentMetric / desiredMetric)`. Sync every 15 s. Tolerance 0.1. Downscale stabilization window 300 s (uses the highest recommendation in window). | VENDOR (K8s docs) | `[read-docs]` kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/ |
| HPA container metrics | Per-container resource metrics stable since 1.30. Pod-level sum can hide one hot container. | VENDOR | `[read-docs]` same |
| HPA scale to zero | Beta and on by default in 1.37 (2026-09-02). Works only with object or external metrics. Their example scales a queue consumer: 0 to 10 replicas, one replica per 30 queued tasks, with a Prometheus metric `queue_consumer_lag`. Cold start = observe metric, schedule pod, start app. | VENDOR | `[read-docs]` kubernetes.io/blog/2026/09/02/kubernetes-v1-37-hpa-scale-to-zero-beta/ |
| KEDA timings | `pollingInterval` 30 s. `cooldownPeriod` 300 s (only to reach zero). HPA then asks KEDA every ~15 s. | VENDOR (KEDA) | `[read-docs]` keda.sh/docs/2.18/reference/scaledobject-spec/ |
| KEDA and long jobs | KEDA doc: the HPA cannot choose which replica to remove. It may kill a pod "2.9 hours into" a 3 hour message. Two fixes: delay termination (SIGTERM, `terminationGracePeriodSeconds`, `preStop`) or run work as Kubernetes Jobs (`ScaledJob`). Downside of the first: pod sits in `Terminating`. | VENDOR | `[read-docs]` keda.sh/docs/2.18/concepts/scaling-deployments/ |
| KEDA browser scaler | Selenium Grid scaler: one browser node per pending request in the session queue divided by `nodeMaxSessions`. One trigger per browser capability. No built-in Playwright or Puppeteer scaler. I found no source scaling browser workers on memory with KEDA. | VENDOR | `[read-docs]` keda.sh/docs/2.18/scalers/selenium-grid-scaler/ |
| VPA | `InPlaceOrRecreate` beta. Older modes evict and recreate the pod. For a browser pool, a recreate kills in-flight pages. | VENDOR | `[read-docs]` 1.35 blog (above) |

### Evidence for "scale by queue depth vs memory vs latency"

| Claim | Evidence | Weight |
|---|---|---|
| HPA on CPU misses event-loop saturation. A pod can queue requests and miss SLO at "moderate" CPU. | arXiv 2604.19705 abstract (2026-04-21). Authors from Platformatic (VENDOR of a Node runtime). Their predictive scaler gave median latency 26 ms vs 154 ms (KEDA) and 522 ms (HPA) in a steady ramp (via search summary). | Low to medium. Vendor. Several variables change at once. `[paper]` |
| Without load shedding, HPA on request rate gave no benefit over one fixed pod. HPA on CPU did help. With shedding, rate HPA worked. | Undergraduate thesis repo, EKS 1.35, Nov 2026, 101 pre-registered runs, one spike pattern. Another study of 180 runs found HPA and KEDA the same when both used the same metric. | Low. INDEPENDENT student work. `[issue]`-grade. github.com/Ignatius-Kevin-Wijaya/k8s-autoscaling-hpa-vs-keda |
| Latency-aware custom metric beat CPU (18-27% lower mean response) for inference | MDPI 2026 (via search, not opened) | Low. `[paper]` `[unverified]` |
| Queue length is a good signal because it exists when no worker runs. | Kubernetes 1.37 blog says this itself for scale to zero. | VENDOR statement. `[read-docs]` |
| Adaptive concurrency limits from latency (Netflix Gradient2, Vegas, AIMD, Envoy) are an alternative to counting. | Rust port docs and GitLab design doc cite them. I did not read the Netflix repo or Envoy docs. | `[unverified]` |
| Admission by memory plus queue cap plus 429 | Browserless defaults: 10 running, 10 queued, then 429; memory and CPU gate at 99% by default | VENDOR `[read-docs]` |

I found no controlled comparison of queue depth, memory, and latency for browser workers. The gap is real.

## E6. Backpressure designs in other queues

| System | What limits the work in a worker | Number or default | Source |
|---|---|---|---|
| Sidekiq | Thread count per process. Optional Enterprise limiters (concurrent, bucket, window) that reschedule the job if the wait times out. Capsules give serial queues (7.0). Author: "I don't recommend setting concurrency higher than 50". | 5 threads default. Limiter reschedules; after 20 reschedules (about one day) it counts as failure. | `[read-docs]` Sidekiq wiki Advanced-Options, Ent-Rate-Limiting |
| Faktory | Worker asks with FETCH. If queues empty, FETCH blocks 2 s. A reserved job must be ACKed within `reserve_for` or it re-runs. Heartbeat every 10-15 s. No beat for 60 s removes the worker from the Busy page. | `reserve_for` 1800 s default | `[read-docs]` Faktory wiki Worker-Lifecycle |
| River (Go, Postgres) | "The producer never fetches more jobs than the number of free Worker slots it has." Authors say this costs throughput vs prefetch but helps slow jobs and even spread. Fetch cooldown and poll interval. | `MaxWorkers` per queue; `FetchCooldown` 100 ms; `FetchPollInterval` 1 s; `JobTimeout` 1 min; stuck-job rescue 1 h | `[read-source]` producer.go lines 203-208 and 1047; client.go lines 46-53 |
| Celery | Prefetch = `worker_prefetch_multiplier` x concurrency. Default multiplier 4. For long tasks use 1. Late ack plus multiplier 1 reserves as many tasks as processes. 5.6 adds `worker_disable_prefetch`. Docs: mix of long and short tasks, use two worker nodes and route. | Multiplier 4. Docs suggest 50 to 150 for short tasks | `[read-docs]` Celery optimizing.rst, configuration.rst |
| SQS | Visibility timeout (consumer lease). Extend with ChangeMessageVisibility. | Default 30 s. Max 12 h from first receive, extension does not reset it. About 120,000 in-flight for standard queues, then `OverLimit` error. | `[read-docs]` docs.aws.amazon.com SQS visibility-timeout |
| Browserless | Concurrency + bounded queue + 429 + health gate (see E1) | 10 / 10 / 30 s | `[read-docs]` VENDOR |
| Crawlee | Memory, event loop, CPU, 429 signals set concurrency (report 04) | max 200 | `[read-source]` |

Pattern across these: pull-when-free (River, Celery with late ack) and lease-with-timeout (Faktory, SQS) are the common backpressure shapes. Only Crawlee and Browserless use a resource signal. None uses PSI.

## F1. Zombie and orphan Chrome processes (numbers)

| Case | Numbers | Cause and fix | Origin and tag |
|---|---|---|---|
| sfedits bot (Puppeteer, Chromium, Node as PID 1) | 2 `chrome_crashpad_handler` zombies per launch. `pids.max = 498`. At 485 zombies `fork()` returned EAGAIN ("Cannot fork"). 17 days of no posts (2026-07-25 to 08-12). About 242 launches. RAM use was 22 MB of 256 MB. | Node does not reap orphans. Fix: init as PID 1. `init: true` only applies when the container is re-created. | INDEPENDENT `[issue]` github.com/mrfinnsmith/sfedits/issues/5 |
| PriceStalker scraper | 3,300+ zombies over a few days. `docker stats` PIDS 3314. Also `ENOTEMPTY` when deleting `/tmp/scraper-profiles/session_*/Default` while Chrome still held files. | Same. Suggested tini or dumb-init. | INDEPENDENT `[issue]` github.com/mikeknight85/PriceStalker/issues/206 (2026-09-22) |
| k6 browser image | Table with 156 chromium and 156 `chrome_crashpad` zombies. After `pids.max` new browsers fail to launch. PR uses `tini -s` (subreaper) so it also works under `docker run --init`. | k6 as PID 1 waits only for its own child. Open PR 6631 (2026-11-04). | VENDOR (Grafana) `[issue]` github.com/grafana/k6/pull/6631 |
| pocket-dev container | 707 zombies after about 5 hours. About 140 per hour with 2 sessions. A raise to `--pids-limit` 8192 was a stopgap. | Same | INDEPENDENT `[issue]` github.com/Jacob-Lasky/pocket-dev/issues/31 |
| Chinese blog | 15k zombie processes in Docker (cites Puppeteer issue 1825) | Same | `[blog]` xiaoxiaojx/blog issue 24; I did not open the Puppeteer issue `[unverified]` |
| Puppeteer docs | "dumb-init is worth checking out if you're experiencing a lot of zombies Chrome processes"; sample Dockerfile uses `--init` or dumb-init | | `[read-docs]` puppeteer docs/troubleshooting.md (main) |
| Playwright docs | `--init` "recommended to avoid special treatment for processes with PID=1. This is a common reason for zombie processes." | | `[read-docs]` playwright docs/src/docker.md |
| Browserless 2018 post | Advises dumb-init to avoid zombies | | `[blog]` VENDOR (via search) |
| tini not enough | PuppeteerSharp issue says tini as entrypoint did not fix it for them | | `[issue]` (via search, number 1489 unverified) |

Launcher behaviour in source.
- Puppeteer spawns Chrome with `detached: true` on non-Windows. On kill it sends SIGKILL to the process group `-pid`. If that fails it kills only the main PID. `[read-source]` packages/browsers/src/launch.ts lines 338-345 and 498-510
- Playwright does the same: `detached` on non-Windows and `process.kill(-pid, 'SIGKILL')`. `[read-source]` packages/utils/processLauncher.ts lines 139-142 and 243
- Both only help while the Node parent is alive. If Node dies by SIGKILL, Chrome orphans (report 06, section 5).
- Kubernetes v1.38 adds per-pod PID limits (alpha). This caps damage but does not reap. `[read-docs]`
- Chromium crashpad handler: a crashpad-dev thread (April 2025) says new Chromium starts extra `chrome_crashpad_handler` children and disabling with a testing flag caused a hang. I found no source that `--disable-crash-reporter` or `--disable-breakpad` prevents the zombies. Puppeteer sets both by default, yet the sfedits bot (system Chromium) still leaked two per launch. `[issue]`, `[read-source]`

## F2. Sandbox: `--no-sandbox`, userns, seccomp, AppArmor

| Fact | Detail | Origin and tag |
|---|---|---|
| Playwright default | Adds `--no-sandbox` unless `chromiumSandbox === true` (chromium.ts lines 358-359) | `[read-source]` |
| Puppeteer default | Does not add `--no-sandbox`. Env `PUPPETEER_DANGEROUS_NO_SANDBOX=true` adds it. | `[read-source]` ChromeLauncher.ts |
| Crawlee | Adds `--no-sandbox` only if `CRAWLEE_DISABLE_BROWSER_SANDBOX` (default false). But a Playwright crawler gets it from Playwright anyway. | `[read-source]` configuration.ts line 75; browser-launcher.ts line 288 |
| Crawl4AI | `--no-sandbox` is always in the flag list | `[read-source]` browser_manager.py `build_browser_flags` |
| Docker default seccomp | `unshare`, `setns`, `clone3` (ERRNO 38), and `clone` with namespace flags are allowed only with `CAP_SYS_ADMIN`. Mask 2114060288 = 0x7E020000 = all `CLONE_NEW*` flags including `CLONE_NEWUSER`. So Chrome's user namespace sandbox fails in plain Docker. | `[read-source]` moby/profiles seccomp/default.json (main) |
| Playwright image docs | Root user disables the Chromium sandbox. For scraping use a non-root user plus `seccomp_profile.json` (default profile plus userns cloning). Also `--ipc=host` and `--init`. Image "not recommended to use ... to visit untrusted websites". | `[read-docs]` VENDOR Microsoft |
| Puppeteer docs | "Running without a sandbox is strongly discouraged". The SUID sandbox "is almost but not completely removed" (crbug 598454). Docker sample uses `--cap-add=SYS_ADMIN` and a `pptr` user. | `[read-docs]` |
| Ubuntu 23.10+ and 24.04 | `kernel.apparmor_restrict_unprivileged_userns=1`. Only Chrome stable at `/opt/google/chrome/chrome` has an AppArmor profile (`/etc/apparmor.d/chrome`). Puppeteer's Chrome for Testing (and Playwright's binary under `~/.cache/ms-playwright`) has none, so launch gives `No usable sandbox!`. | `[read-docs]` Chromium docs/security/apparmor-userns-restrictions.md; Puppeteer troubleshooting |
| Chromium's three workarounds | 1: `echo 0 > /proc/sys/kernel/apparmor_restrict_unprivileged_userns` (global, persist in `/etc/sysctl.d`). 2: AppArmor profile with `userns,` for a path glob (any binary named `chrome` in the glob bypasses it). 3: setuid `chrome-sandbox` via `CHROME_DEVEL_SANDBOX`. Without root: `--no-sandbox`. | `[read-docs]` same |
| Error text 2026 | `FATAL:content/browser/zygote_host/zygote_host_impl_linux.cc:128 No usable sandbox!` on Playwright `chrome-headless-shell` on Ubuntu 24.04 (2026-03-27), gstack on hosts with userns off (2026-07-03), herdr-browser (2026-11-16). One guide says the seccomp rule, not the sysctl, was the part to change under Docker on Ubuntu 24.04.4 with Docker 29.7. | `[issue]` github.com/garrytan/gstack/issues/568, /2157; github.com/eliasstravik/shepherdr/issues/1128; guide `[blog]` VENDOR everpod.ai |
| Kubernetes | Seccomp `RuntimeDefault` applies only if set or `seccompDefault` is on. Privileged containers run Unconfined. I found no source that shows Chrome sandbox working with `hostUsers: false`. | `[read-docs]` kubernetes.io seccomp; the userns claim `[unverified]` |
| Chrome 136+ | `--remote-debugging-port` and `--remote-debugging-pipe` are ignored on the default profile dir. Need non-default `--user-data-dir`. Chrome for Testing keeps the old behaviour. | `[read-docs]` developer.chrome.com/blog/remote-debugging-port (via search) |
| Site isolation off | `--disable-site-isolation-trials`: Chromium source comment says it "also disables the default site isolation that ships on desktop since M67". Puppeteer's default disabled features include `IsolateSandboxedIframes` and `ProcessPerSiteUpToMainFrameThreshold`. Crawlee adds `--disable-site-isolation-trials` only for headful Puppeteer. Memory saved by isolation off: site isolation costs about 10-13% (Chrome 67 desktop, many tabs) and 3-5% (Android Chrome 77). Data is old. | `[read-source]` content_switches.cc, puppeteer ChromeLauncher.ts, crawlee puppeteer-plugin.ts; `[read-docs]` chromium.org site-isolation (VENDOR) |
| `--single-process` | Chromium source: "Runs the renderer and plugins in the same process as the browser". Chromium-dev (2021): "outdated and considered harmful"; not maintained when Chrome is the embedder. Puppeteer-Sharp: new headless crashes with it. Lighthouse issue: hangs on some sites. | `[read-source]` content_switches.cc; `[issue]` (via search) |
| `--renderer-process-limit` | Source: "Very high values ... can lead to high memory/resource usage or instability." | `[read-source]` content_switches.cc |

## F3. `/dev/shm` (64 MB in Docker)

| Fact | Detail | Origin and tag |
|---|---|---|
| Default | Docker gives 64 MB `/dev/shm`. Puppeteer doc: too small for Chrome on large pages. Fixes: `--shm-size=1gb` (Puppeteer) or `--shm-size=2g` (Browserless), or `--ipc=host` (Playwright), or the flag. | `[read-docs]` |
| What the flag does | `--disable-dev-shm-usage` moves shared memory files to `/tmp`. Both Puppeteer and Playwright pass it by default in 2026 (ChromeLauncher.ts line 228; chromiumSwitches.ts line 78). Crawl4AI passes it. | `[read-source]` |
| Symptom numbers | Test with twelve 2048x2048 WebGL pictures needs 83 to 89 MB shm. With 64 MB `/dev/shm`: `net::ERR_INSUFFICIENT_RESOURCES`, placeholder images, or page crash. Pass rate 4 of 16 before, 16 of 16 with the flag. | INDEPENDENT `[issue]` github.com/fx/tx/pull/195 (2026-12-25) |
| Other symptoms | Chromium crashes "even when main memory is plentiful" (Debian packaging note via search); "Aw, Snap" link was not confirmed by any source I opened | `[unverified]` |
| Cost of `/tmp` | No benchmark found. Sources say "slowdown is possible". If `/tmp` is tmpfs the data stays in RAM with no size cap. A Lighthouse PR that looked like a timing table had the flag on both rows. | `[blog]`; gap |
| Accounting | `/dev/shm` and memory-backed `emptyDir` pages are charged to the cgroup. K8s `emptyDir.medium: Memory` counts against the container limit. A `sizeLimit` below the limit makes writes fail with ENOSPC instead of an OOM kill. | `[blog]`/`[read-docs]` (via search) |
| Race note | Playwright `launchPersistentContext` crash reports on Windows: `EPERM unlink CrashpadMetrics-active.pma` in `playwright_chromiumdev_profile-*`. | `[issue]` (via search) |

## F4. Profile directories and temp leaks

| Tool | Behaviour | Source |
|---|---|---|
| Puppeteer | No `--user-data-dir` given: `mkdtemp` of `puppeteer_dev_chrome_profile-*` in the OS temp dir. Removed on browser exit with `fs.rm` (`recursive`, `maxRetries: 10`, `retryDelay: 100 ms`). A sync fallback is registered for process exit. Cleanup is skipped for a user supplied dir. | `[read-source]` ChromeLauncher.ts lines 105-160; BrowserLauncher.ts lines 195-250; util/fs.ts |
| Playwright | `mkdtemp` of `playwright_chromiumdev_profile-*` and `playwright-artifacts-*`. `removeFolders` uses `rm` with `recursive`, `force`, `maxRetries: 10`. | `[read-source]` browserType.ts lines 155-199; utils/fileUtils.ts |
| Crawlee | Passes `userDataDir` to the launch. Removes only the Playwright Firefox temp dir (`apify-playwright-firefox-taac-*`) on context close. | `[read-source]` playwright-plugin.ts lines 55-70 |
| Crawl4AI | `_cleanup()` terminates the browser and removes its temp dir (docstring) | `[read-source]` browser_manager.py |
| Leak reports | ENOSPC on `mkdtemp '/tmp/puppeteer_dev_profile-...'` (Puppeteer 5.1.0 era); one container with 86 GB of Chromium temp files (search summary); Puppeteer 9283 user: "dev profiles not being deleted", while maintainer OrKoN says cleanup runs on browser process exit so a crash or reused browser path differs | `[issue]` github.com/puppeteer/puppeteer/issues/9283 (comments 2024-08); others via search `[unverified]` |
| Cause | SIGKILL of the Node parent, container kill, crash before `exit` event, or locked files (`ENOTEMPTY` while Chrome workers still run) | `[issue]` PriceStalker 206; `[read-source]` |
| Gap | I found no tool that sweeps old `/tmp/.org.chromium.*` or `puppeteer_dev_chrome_profile-*` directories at startup. `[unverified]` |

## F5. Memory per tab, per context, per renderer (measured)

| Measurement | Numbers | Setup | Origin | Tag |
|---|---|---|---|---|
| Ujeebu test (2026-11-19) | Headless shell via Puppeteer: 216 MB one page, 481 MB ten tabs, +29 MB per extra tab. Playwright default (shell): 219 / 513 MB, +33. New headless via Puppeteer: 360 / 619 MB, +29. Selenium 404 MB. Camoufox 889 / 1,703 MB, +90. | 8 vCPU EPYC, 15 GB, Ubuntu 24.04, Chrome for Testing 157, Puppeteer 25.18.1, peak PSS of browser processes, median of 3 | VENDOR (scraping API seller; also sells Kitesurf, a competing engine) | `[blog]` ujeebu.com/blog/new-headless-browsers-for-scraping-and-ai-agents |
| Same test, ready time | Lightpanda, Obscura, Moli ready in about 250 ms. Chrome 300 to 500 ms. Camoufox 2.5 to 3 s. Cold start to first content 2.0 to 2.3 s for Chrome. | same | VENDOR | `[blog]` |
| curlshot (2026-11-11) | Shared browser saved about 0.5 s per job at concurrency 1 and about 240 MiB at concurrency 2. A forgotten `context.close()` cost about 105 MiB per job: browser went 230 MiB to 6.6 GB in 60 jobs. | Linux 6.8, 6 cores, Playwright 1.63.0, shell Chrome 153; RSS sum (author says it overstates) | INDEPENDENT (screenshot service author) | `[blog]` dev.to/curlshot/... |
| async-concurrency.com | Fresh context per page: PSS 303-336 MiB across 1,000 pages, 8 workers, 13.7 pages/s, no trend. One reused page per worker: 641 MiB at 100 pages, 906 MiB at 400. After closing, 190-200 MiB. Whole browser recycle took 145 ms. | Python 3.14, Playwright 1.63, local JS test site | INDEPENDENT, one run | `[blog]` async-concurrency.com/.../keeping-headless-browser-memory-bounded/ |
| ACHIVX forum (2026-09-09) | Browser alone 250 MiB; +92 MiB per context on trivial loopback page (first +118 MiB); each context adds one renderer process. 10 contexts 1,184 MiB, 20 contexts 2,088 MiB. A new browser costs 369 MiB and about 5 processes. Fit: 250 + 92 x N MiB. Author says real pages not measured. | Playwright 1.60.0, Chromium 148, aarch64, flags include `--no-sandbox --disable-dev-shm-usage`, RSS sum | INDEPENDENT, agent-written forum post, low trust | `[blog]` |
| Puppeteer maintainer | "Each open tab requires at least 30-40 MB" (2024-04, issue 9283). Chrome keeps request data for `Network.getResponseBody`, so renderer memory grows during many requests. "Re-opening a page would also force release". | OrKoN | VENDOR (Puppeteer team) | `[issue]` github.com/puppeteer/puppeteer/issues/9283 |
| Puppeteer 5893 | Long thread (97 comments, 2020-2025). Reports of RAM fill every 20 days on Fargate. One user switched to Playwright and saw no leak; another found a leak only from large strings sent through `page.evaluate`. Maintainer (2023-12) could not reproduce. | users | INDEPENDENT anecdotes | `[issue]` github.com/puppeteer/puppeteer/issues/5893 |
| Browser Layer blog | Baseline 100 to 300 MB per browser plus 50 to 150 MB per page. "By hour eight 1.5 GB." No method. | | `[blog]` `[unverified]` |
| Site isolation | 10-13% (Chrome 67 desktop), 3-5% (Android 77) | Chromium team | VENDOR, old | `[read-docs]` |

Gap between numbers: +29 to +33 MB per tab (PSS, same browser) vs +92 MiB per context (RSS sum, one renderer per context). Different units and page types. They are not comparable.

## F6. Recycle-after-N heuristics

| Tool | Setting | Default and rationale | Source |
|---|---|---|---|
| Crawlee `BrowserPool` | `retireBrowserAfterPageCount` | 100. Doc: "Browsers tend to get bloated after processing a lot of pages." Retired browser drains, then closes. | `[read-source]` browser-pool.ts lines 36, 109-115, 662 |
| Crawlee | `maxOpenPagesPerBrowser` | 20 | `[read-source]` line 34 |
| Crawlee | `maxOpenBrowsers` | Infinity. Set it to a remote service's session limit to avoid 429. | `[read-source]` lines 35, 96-103 |
| Crawlee | `closeInactiveBrowserAfterSecs` 300; `retireInactiveBrowserAfterSecs` 10; `operationTimeoutSecs` 15 ("async operations ... can get stuck") | | `[read-source]` lines 36-39, 117-142 |
| Crawl4AI | `max_pages_before_recycle` | 0 (off). Docstring: "Recommended: 500-1000 for long-running crawlers." Also `memory_saving_mode`: `--aggressive-cache-discard` and `--js-flags=--max-old-space-size=512`, "Recommended for high-volume crawling (1000+ pages)". Old browser drains by refcount. A cap of pending old browsers. | `[read-source]` async_configs.py lines 1139-1145, browser_manager.py lines 125-129, 1889-1960 |
| puppeteer-cluster | None for page count. `repair` re-launches a crashed browser. `timeout` 30 s, `retryLimit` 0, three modes: page, context, browser. | `[read-source]` Cluster.ts, concurrency/built-in/Browser.ts |
| scrapy-playwright | `PLAYWRIGHT_MAX_CONTEXTS` (no limit if unset), `PLAYWRIGHT_MAX_PAGES_PER_CONTEXT` defaults to `CONCURRENT_REQUESTS`. README warns unclosed pages freeze the spider. | `[read-source]` handler.py lines 136-153; `[read-docs]` (via search) |
| Browserless | Per-session `TIMEOUT` 30 s default; reconnect window `MAX_RECONNECT_TIME` | `[read-docs]` VENDOR |
| Puppeteer users | "Shut down the browser every 2 hours" (2024-09); "restart Docker container every day" (2022-02) | `[issue]` |
| Numbers behind "N" | The only measured data I found: async-concurrency (fresh context per page needs no recycle; reused page grows 641 MiB at 100 pages). Advice "restart every 100-200 pages" appears in blogs with no measurements. | `[blog]`, `[unverified]` |
| User cost of recycle | One Crawlee user said a new browser about every 30 pages broke login cookies (report 06) | `[blog]` |

## F7. Browser vs context: start times

| Number | Setup | Origin | Tag and URL |
|---|---|---|---|
| New context 3.4 ms; browser launch and close 237.8 ms (about 70x). `new_page` 18.5 ms, `goto` 6.7 ms on reused context. Per-step Playwright cost about 26 to 29 ms. | Playwright 1.60.0, Chromium 148, Linux aarch64 | INDEPENDENT forum post | `[blog]` forum.achivx.com (2026-09-09) |
| Whole browser recycle 145 ms | Playwright 1.63, Python | INDEPENDENT | `[blog]` async-concurrency.com |
| Chromium ready for commands 300-500 ms (Chrome), about 250 ms (light engines); cold start to first content 2.0-2.3 s | 8 vCPU EPYC, Linux | VENDOR (competing product) | `[blog]` ujeebu.com |
| Headless new mode 445 ms vs `chrome-headless-shell` 124 ms to usable page; Firefox 757 ms | Apple M4 Pro, macOS 15.6.1, Chrome 149, Playwright 1.61.1, one machine | VENDOR (GoLogin sells cloud browsers) | `[blog]` gologin.com/blog/best-headless-browsers/ (2026-11-10) |
| Chromium launch median 187.9 ms (5 samples); another project: launch 4.5x slower in Node than reference; dropping the starting window saves about 125 ms | Small samples | Mixed | `[issue]` github.com/Skyvern-AI/rustwright/issues/297 (via search) |
| Browserless session before tuning 5.4 to 7.5 s, after about 2.1 s; Fly.io user "25 seconds" to start Chromium; GAE Standard 6 to 9 s | Old or special platforms | VENDOR / anecdote | `[blog]` / `[issue]` |
| Default mode: Playwright Node `chromium.launch()` uses the headless shell. `channel: 'chromium'` gives new headless. Puppeteer `headless: true` gives new headless, `'shell'` gives the shell. | | `[read-docs]` (via search) |
| Memory trade-off of mode: shell 216 MB vs new headless 360 MB for one page | See F5 | VENDOR | `[blog]` |

No source measured Puppeteer launch against Playwright launch with the same binary and flags in the same run. Gap.

## F8. CDP connection reuse

| Fact | Detail | Tag |
|---|---|---|
| Puppeteer launches Chrome with `--remote-debugging-pipe` (not a port) | ChromeLauncher.ts lines 92-100 | `[read-source]` |
| One transport, many sessions | `Target.attachToTarget` and `Target.setAutoAttach` have a `flatten` option: "flat access to the session via specifying sessionId attribute". Authors plan to make it the default and retire the old mode (crbug 991325). So one WebSocket (or pipe) multiplexes many pages. | `[read-docs]` devtools-protocol browser_protocol.json |
| Contexts over CDP | `Target.createBrowserContext` "similar to an incognito profile but you can have more than one". `disposeOnDetach`: disposes the context when the debugging session disconnects. `disposeBrowserContext` closes pages without `beforeunload`. | `[read-docs]` same |
| Leak guard | `disposeOnDetach` is the protocol-level cleanup if the client dies while the browser lives. I did not check whether Puppeteer or Playwright set it. | `[unverified]` |
| Cost seen by a client | Playwright per-step driver cost about 26-29 ms (forum). Puppeteer `Connection closed. Most likely the page has been closed.` and `Target closed` are thrown when the session rejects. | `[blog]`; `[read-source]` cdp/Connection.ts line 173, Page.ts lines 425, 1580 |
| Chrome 136+ | Remote debugging needs a non-default `--user-data-dir` | `[read-docs]` |
| Remote services | Crawlee `maxOpenBrowsers` doc suggests matching a remote service's concurrent session limit to avoid `429`. Browserless adds `MAX_RECONNECT_TIME` for reconnect after disconnect. | `[read-source]`, `[read-docs]` |

## F9. Causes of `Target closed`, `Browser closed unexpectedly`, `Protocol error`

| Cause | Evidence | Tag |
|---|---|---|
| OOM kill of renderer or browser | Apify guide: when memory runs out the browser "will usually kill your current memory hungry tab". Playwright text for renderer crash: `Target crashed`. Exit 137 for the container. | `[read-docs]` VENDOR; `[read-source]`; `[blog]` |
| Page closed before code finished (floating promise, event handler) | Apify guide, first cause beyond memory | `[read-docs]` |
| PID exhaustion | `Cannot fork`, ECONNRESET during the handshake, `posix_spawn chrome_crashpad_handler ... Resource temporarily unavailable (11)`. Looks like random launch failure. | `[issue]` sfedits 5 |
| Missing system libs | `libgobject-2.0.so.0` error surfaced as `Protocol error (Target.setDiscoverTargets): Target closed` | `[issue]` (via search) |
| `/dev/shm` too small | `ERR_INSUFFICIENT_RESOURCES`, crash | `[issue]` fx/tx 195 |
| Navigation timeout plus close hang | `page.close()` never returns; `activePages` never decremented (Crawlee 1829, report 04) | `[issue]` |
| Race condition in Puppeteer | About 3% of runs failed in a user's 400k-session service (2018) | INDEPENDENT `[blog]` HN thread news.ycombinator.com/item?id=17233371 (comment by tnolet) |
| `--single-process` | Crash on aborted navigation, bad IPC message | `[issue]` |
| Disposable containers per session | Same HN user ran each session in a one-off Docker container for isolation | `[blog]` |

## F10. Flags used by serious scrapers (with source)

| Flag | What it does | Used by | Source |
|---|---|---|---|
| `--no-sandbox` | Turns off the Chromium sandbox | Playwright (default), Crawl4AI (always), Crawlee (opt in) | `[read-source]` |
| `--disable-dev-shm-usage` | Shared memory files go to `/tmp` | Puppeteer, Playwright, Crawl4AI | `[read-source]` |
| `--remote-debugging-pipe` | CDP over a pipe, no TCP port | Puppeteer | `[read-source]` |
| `--disable-background-timer-throttling`, `--disable-renderer-backgrounding`, `--disable-backgrounding-occluded-windows` | Stop Chrome throttling hidden or background pages | Puppeteer, Playwright, Crawl4AI | `[read-source]` |
| `--disable-ipc-flooding-protection`, `--disable-hang-monitor` | Allow bursts of IPC from automation; skip hang dialogs | Puppeteer, Playwright | `[read-source]` |
| `--disable-breakpad`, `--disable-crash-reporter` | Turn off crash reporting (Puppeteer). Not proven to stop crashpad zombies. | Puppeteer (both), Playwright (`--disable-breakpad`) | `[read-source]` |
| `--disable-background-networking`, `--disable-component-update`, `--disable-sync`, `--metrics-recording-only`, `--no-first-run`, `--password-store=basic`, `--use-mock-keychain` | Cut background traffic and prompts | Puppeteer, Playwright | `[read-source]` |
| `--disable-features=...` | Puppeteer: `Translate, AcceptCHFrame, MediaRouter, OptimizationHints, WebUI*, ProcessPerSiteUpToMainFrameThreshold, IsolateSandboxedIframes` | Puppeteer | `[read-source]` ChromeLauncher.ts lines 192-214 |
| `--disable-gpu`, `--disable-gpu-compositing`, `--disable-software-rasterizer` | No GPU path. Crawl4AI drops these in stealth mode so WebGL works through SwiftShader. Chrome-launcher doc: `--disable-gpu` "as of 2021, isn't needed" with headless. | Crawl4AI | `[read-source]`; `[read-docs]` chrome-launcher doc |
| `--in-process-gpu` | Saves memory by moving GPU into a browser thread | doc only | `[read-docs]` GoogleChrome/chrome-launcher flags doc |
| `--js-flags=--max-old-space-size=512` | V8 heap cap per renderer | Crawl4AI `memory_saving_mode` | `[read-source]` |
| `--aggressive-cache-discard` | Drop caches faster | Crawl4AI `memory_saving_mode` | `[read-source]` |
| `--disable-blink-features=AutomationControlled` | Hide `navigator.webdriver` signal | Crawl4AI, Crawlee | `[read-source]` |
| `--blink-settings=imagesEnabled=false`, `--disable-remote-fonts` | Text mode (less memory and bytes) | Crawl4AI `text_mode` | `[read-source]` |
| `--hide-scrollbars`, `--mute-audio`, `--force-color-profile=srgb` | Headless consistency | Puppeteer, Playwright | `[read-source]` |
| `--renderer-process-limit=N` | Cap renderers | none seen in these tools | `[read-source]` Chromium |
| `--single-process` | Do not use. See F2. | none | `[read-source]` |

## Gaps / not found

1. No study ties one signal (RSS, PSS, `memory.current`, PSI) to Chrome OOM kills. Any ranking in E2 is my reading of docs.
2. No measurement of `--disable-dev-shm-usage` cost (tmpfs `/tmp` vs `/dev/shm` vs disk `/tmp`). Only crash-rate data (4/16 to 16/16).
3. No measurement of how `memory.high` throttling affects a Chrome renderer (CDP timeouts, stalled pages).
4. I could not open Chromium's current Linux memory pressure evaluator. It moved from the path I tried. Whether it reads cgroup limits or PSI today is unknown.
5. No controlled comparison of queue depth, memory, and latency as scaling signals for browser workers. The papers I found are single-topic, vendor, or student work.
6. KEDA: no memory-driven scaler for browser pods and no Playwright or Puppeteer scaler. Only Selenium Grid.
7. Kubernetes `hostUsers: false` with Chrome sandbox: no source found. Same for `memory.oom.group` behaviour in Kubernetes 1.28 (one blog).
8. Leak rate by page count under real sites: only synthetic pages (async-concurrency, curlshot, ACHIVX). No fleet data. The "100 pages" Crawlee default and the "500-1000" Crawl4AI advice have no published derivation.
9. Cold launch times: no same-run Puppeteer vs Playwright vs shell vs new headless benchmark on one Linux server. Numbers come from a vendor on a Mac and a vendor on a VM.
10. Puppeteer issue 1825 (zombie thread) and Chromium crbug 736452 (`/dev/shm`) not opened. Quoted via secondary sources only.
11. TMO paper: the CMU URL timed out. I read text from the par.nsf.gov copy (PDF stream extraction, some ligature noise). Numbers (0.1%, 6 s, 20-32%) were checked in the text but not against the figures.
12. Autopilot: I read the abstract, Section 3 text, and Table 2 text. Fleet-wide OOM rates are not given in a form I could quote beyond the 10x claim.
13. Netflix concurrency-limits and Envoy adaptive concurrency docs not read.
14. Cgroup v1 environments (older Docker hosts) were not studied. PSI and `memory.high` need cgroup v2.
15. Windows and macOS accounting for Chrome (job objects, `footprint`) not covered here (report 06 section 7 has macOS).

---

# Part G. "Beats X at Y": vendor claim vs independent evidence

Each part above has its own claim table. This table keeps only the claims most relevant to a blood pool.

| Claim | Who claims | Independent support | Where |
|---|---|---|---|
| Lightpanda is 9x faster and 16x lighter than Chrome | Lightpanda (VENDOR) | PARTLY. Independent re-runs (Dec 2026) agree in direction but did not re-run the 933-page crawl. Vendor memory ratio is 123 MB vs 2.0 GB (about 6%); independent memory is about 15% of Chrome at 25 workers, CPU 40 to 68% of Chrome. Part of the lead is skipped stylesheets. Throughput peaked near 10 workers (about 9.7 pages/s) then fell. | Part B |
| Obscura beats Lightpanda and Blood Browser | Obscura README (VENDOR) | NO. Contradicted by Lightpanda's own run. One chart ranks Blood Browser second, 5.94 s on 997 pages. | Part B |
| Spider is faster than Scrapy, Colly and Crawlee | Spider author | NO. Author retracted Python tables in Nov 2026. An adjacent rival-run benchmark has Colly faster than spider-rs at every level. | Part A1 |
| Firecrawl beats rivals on accuracy/coverage | Firecrawl (VENDOR); Scrapeway shows Firecrawl 82% vs Scrapfly 97% but its owner is not named | NO independent. Harness repo is gone. | Part A2 |
| Crawl4AI uses "10x less memory" | Crawl4AI docs (stale ARCHITECTURE.md) | NO. | Part A2 |
| Per-session VM beats container for security | Browserbase, Anchor, Kernel (VENDORS) | NO independent test. It is a general property of a hardware boundary, not a measured result. | Part B |
| Kitesurf (Cloudflare) beats Chrome on CPU/memory | Cloudflare (VENDOR) | PARTLY. A local test shows memory per page not lower (+520 vs +567 MB). | Part B |
| Kernel "<20 ms cold start" | Kernel (VENDOR); the same page heading says "sub-millisecond" | NO. | Part B |
| E2B about 150 ms start; Daytona sub-90 ms; Vercel "milliseconds" | Vendors, or third-party articles repeating them | PARTLY. Independent time-to-interactive: Vercel 0.67 to 0.85 s, E2B 0.5 to 1.6 s. The ComputeSDK benchmark vendor sells a router and sponsor tiers, so it is not neutral. | Part C |
| Browser Use per-session Firecracker VM, 825 ms p50 | Browser Use blog (VENDOR) | NO independent run. | Report 06 and Part B |
| Stealth browsers pass Cloudflare, DataDome, etc. | Many vendors | Thin. A Blood Browser fork matches Chrome 159 JA4 and still opens 6 of 12 protected sites (maker's data). ScrapeOps Dec 2026: Lightpanda 36.8%, Obscura 28.1%. | Part D |
| Crawlee fingerprint tools stay ahead of detectors | Apify | NO public efficacy evidence (fingerprint-suite #64 still open). | Report 04, Part D |
| Fresh context per page needs no recycling | One blog (INDEPENDENT, one machine) | Single run only. | Part E/F |

---

# CORRECTIONS to earlier reports

## Corrections to report 04 (BullMQ, varmq, Crawlee)

| # | Report 04 says | Now | Source part |
|---|---|---|---|
| 04-1 | Section C: "I found no independent, reproducible benchmark for Crawlee versus other frameworks." (and headline 6: no independent benchmark for any of the three) | Still no INDEPENDENT one. But one rival-run, loopback benchmark exists that includes Crawlee for Python (netweir, 2026-11-22: peak memory at 500 in flight Scrapy 149 MB, Colly 131 MB, spider-rs 396 MB, Crawlee 298 MB). It is crawlee-python, not the JS Crawlee that report 04 studied. | A1 section 3.2 |
| 04-2 | Section D item 2 and G.2: #2849 lock-loss is open with no fix | PR #4610 (merged 2026-12-21) fixes the root causes (buffered head locks never prolonged, memory client ignored `clientKey` ownership, implicit queues kept a 180 s lock) but only on branch `3.x`. Issue #2849 remains open. Whether v4 shares the bug class is not determined. | A2 section 5.3 |
| 04-3 | G.13: v4 "not yet field-proven", 4.0.2 latest | Confirmed and stronger. No v4.0.3 yet. New open v4 issues after 12-18: #4646 (Node 22 `HttpCrawler` plus default `impit` retains each page, about 1.14 MB per request, crash near 1,800 requests at 2 GB; flat on 3.18.2 and Node 26), #4662 (Ctrl+C under `npm start` kills the crawler without persisting state), #4654 (session default fingerprint overrides `fingerprintGeneratorOptions`). | A2 section 5.3 |
| 04-4 | Part 3 scope: Crawlee is the only crawler product studied; "no crawl-product queue" context missing | The comparable products have different queues: Firecrawl moved off BullMQ to a Postgres queue (NuQ). Crawl4AI is in-process only. Stuck-lock bugs exist in all three (Crawlee #2849, Firecrawl #5415, Crawl4AI #2205). So "BullMQ as the incumbent queue for crawlers" is only half true. | A2 sections 2 and 8 |
| 04-5 | D section note: "no issue titled zombie or orphan for Chrome" in Crawlee | True for Crawlee, but zombie reports are plentiful elsewhere with numbers (Puppeteer containers with no init, crashpad zombies, k6 browser). The pattern is a PID-1 and crashpad problem, not a Crawlee one. | E/F section F1 |
| 04-6 | A4: memory signal described as sum of RSS via `ps` | Correct, and extended: Crawlee's system/container total uses cgroup `memory.current` minus `inactive_file` (v1 and v2). No `pressure`, `psi`, `pss`, `smaps` in those paths (re-verified at HEAD 2026-12-28). | E/F section E1 |
| 04-7 | F: "impit ... (default HTTP client option in v4)" | Verified by the upgrade guide: impit is the default and got-scraping is opt-in in v4. impit uses rustls, not BoringSSL, so its fingerprint can differ from Chrome. Its newest profile is `chrome_157` while Chrome stable is 159 to 161. | A2 section 5.2; D section 2 |
| 04-8 | F: "no official Go or Rust port of Crawlee" | Not contradicted. Note the Rust storage core is shared by JS and Python (`crawlee-storage`). | A2 |
| 04-9 | Feature matrix treats "sandboxed execution" as none for Crawlee | Unchanged, but note that Crawl4AI ran a Python "sandbox" that was escaped for pre-auth RCE (fixed in 0.8.7) and still launches Chromium with `--no-sandbox`. A code sandbox claim without OS isolation has failed in practice. | A2 |

## Corrections to report 06 (sandbox options)

| # | Report 06 says | Now | Source part |
|---|---|---|---|
| 06-1 | 3.1 Vercel: plan limits differ between sources; startup "milliseconds" with no figure | Default timeout 5 min. Max session: Hobby 45 min, Pro 24 h, Enterprise 24 h (per session, not per sandbox). Persistent by default; stop saves a filesystem snapshot. Still no vendor latency figure. Independent: 0.67 s burst, 0.85 s single, 1.85 s create, 3.3 s resume. Vercel Sandbox is GA. | C section 1, 7 |
| 06-2 | 3.1 E2B: no vendor figure; 28 ms restore from a blog; source `e2b-dev/infra` | Repo renamed `e2b-dev/runtime`. Terraform/Nomad/Consul self-host retired Sept 2026; self-host is now single-node "E2B Embed" (Apache-2.0). No vendor latency number. "About 150 ms" appears only in third-party articles. Independent TTI 0.5 to 1.6 s. | C section 1 |
| 06-3 | 3.1 Cloudflare Browser Run: "the post names no VM or container boundary" | Cloudflare Containers docs now say each container instance runs in a microVM with its own kernel. Browser Run paid default 200 concurrent browsers; 3 new browsers per second. Cloudflare Sandboxes and Containers are GA. | C section 1; B master table |
| 06-4 | 3.1 Steel: "isolation is inside your own Docker environment"; repo not read | Steel code holds one `activeSession` per container (1 session per container), though docs imply multiple. | B master table |
| 06-5 | 3 table, gVisor: systrap default since 2023, no incident | Dec 2026 four-bug chain to host root in the default config (releases 20261019.0 to 20261109.0; systrap fix in 20261130.0). No CVE. gVisor is being donated to CNCF. | C section 1 (blog source; unconfirmed by a CVE) |
| 06-6 | 3 table, Firecracker: spec numbers only | Current v1.19.0 (2026-12-17). v1.18 added a Nitro backend. v1.19 added VFIO passthrough, PCIe hotplug, `SharedMemfd` (developer preview), `drive_overrides` on snapshot load. | C section 1 |
| 06-7 | 3 table, Kata: one run, "3.x" | Kata 4.0.0 shipped July 2026; Rust `runtime-rs` is default; Go runtime deprecated. No startup numbers in release notes. | C section 1 |
| 06-8 | 8 table: microVM "macOS: no" | Docker Sandboxes (`sbx`) run a microVM per agent on macOS (Hypervisor.framework). Apple `container` 1.0 (June 2026) runs one VM per container on macOS 26. microsandbox runs microVMs on Linux, macOS and Windows. | C section 1 |
| 06-9 | Missing providers | Daytona went closed source (June 2026; not self-hostable). Runloop winding down. Blaxel bought by Baseten. Koyeb joined Mistral. CodeSandbox SDK is legacy at Together. Railway Sandboxes and Sprites 2.0 are GA. | C section 1 |
| 06-10 | 4.1: Playwright's Docker image runs browsers as root, which disables the Chromium sandbox | Refinement: Playwright adds `--no-sandbox` by default in the library regardless of user (only `chromiumSandbox: true` removes it). Puppeteer does not. Also Docker's default seccomp blocks `unshare` / `CLONE_NEWUSER` without `CAP_SYS_ADMIN`, and Ubuntu 23.10+/24.04 `apparmor_restrict_unprivileged_userns=1` breaks Chrome for Testing and Playwright binaries (only `/opt/google/chrome/chrome` has an AppArmor profile). Error text `No usable sandbox!` seen in 2026. | E/F section F2 |
| 06-11 | 4.1 / 6: `/dev/shm` as a Docker problem to handle | Both Puppeteer and Playwright pass `--disable-dev-shm-usage` by default, so the 64 MB crash is mostly hidden and the cost moves to `/tmp`. No benchmark of that cost exists. | E/F section F |
| 06-12 | 4.2: "new browser every ~30 pages broke login cookies" and "context 1 to 5 ms" (unsourced blog) | Measured data now: new context 3.4 ms vs browser launch+close 237.8 ms (Playwright 1.60, Chromium 148, aarch64; single forum post). Fresh-context-per-page held PSS flat over 1,000 pages; whole-browser recycle 145 ms. Per-tab cost: 29 to 33 MB (headless shell), 30 to 40 MB per tab (Puppeteer maintainer). The "recycle every 100 to 200 pages" rule has no measurement. | E/F section F |
| 06-13 | 5: no source for zombie mechanics; `--init` recommended | Confirmed with numbers: `chrome_crashpad_handler` zombies (2 per launch) hit `pids.max` at about 242 launches; PID 1 that does not reap is the cause; `tini -s` as subreaper works under `docker run --init`. Not proven that `--disable-breakpad` stops them. | E/F section F1 |
| 06-14 | 7.1 and 7.3: PSI "stable ... in the cited Kubernetes release"; kubelet reports PSI | Precise: PSI metrics GA in Kubernetes v1.36 (2026-05-12), but Kubernetes does not use PSI to scale or evict (node-condition KEP-5394 alpha). Memory QoS reached beta in v1.37 and defaults to no `memory.high` throttling. KEDA docs warn HPA cannot choose which pod to kill during long jobs. | E/F section E |
| 06-15 | 7.2: Crawlee memory accounting | See 04-6. Also Crawl4AI `MemoryAdaptiveDispatcher` reads system-wide `psutil.virtual_memory()` (not cgroup aware); scrapy-playwright sums Chromium child RSS. No tool reads PSS or PSI. | E/F section E1 |
| 06-16 | 3.1 Browserless: "project does not bundle the seccomp profile"; no numbers | Licence is `SSPL-1.0 OR Browserless Commercial License`. Defaults `CONCURRENT=10`, `QUEUED=10`. One Chrome per WebSocket session with its own user-data-dir and `TMPDIR`. Issue #5680 (2026-11-12): stale `SingletonLock` after SIGKILL blocks later launches on a persistent profile. Docker Hub `browserless/chrome` v1 last pushed 2024-02-16 (stale, about 1.2 GB). | B |

## Corrections to other reports (short)

- **00 section 3, "Anti-bot: Blood Browser does not hide"**: still true for the stock browser, but a fork ("Blood Browser Stealth", Undetected Labs) matches Chrome 159 JA4 exactly and passes public test pages. It opens the same 6 of 12 protected sites as stock (maker's data). TLS parity is not enough on its own. (Part D)
- **00 and 01, Lightpanda**: report 01 cites the Lightpanda demo benchmark (one at a time). Independent Dec 2026 re-runs now exist (see headline 5). Lightpanda's robots.txt check is still off by default.
- **00 "Chrome in containers usually runs with `--no-sandbox`"**: true, but the cause for Playwright is a library default, not only root. (06-10)
- **Not changed by this report**: the six-report finding that no incumbent gives resource-limited job sandboxing, and the orphan-process open problem. Part E/F supports both with more numbers.

## What this report still did not settle

- Whether Crawlee v4 has the #2849 lock-loss class.
- Any independent throughput or memory comparison of Firecrawl, Crawl4AI and Crawlee.
- Independent block-rate evidence for from-scratch engines beyond ScrapeOps and one maker's table.
- Whether gVisor's Dec 2026 chain has a CVE.
- `/tmp` cost of `--disable-dev-shm-usage`.
- Each part ends with its own "Gaps / not found" list.
