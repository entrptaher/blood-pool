# 10 - Landscape study: Blood browsers, crawlers, PDF engines, workers, and outside comparators

Research only. No design. No product code. Date: 2026-12-28 (all "days old" statements use this date).
Method: GitHub REST API (read-only), shallow clones of untrusted repos (read only, nothing was built or run), web search and page fetches, and three subagents that read repos in parallel.
Clones: `<research-cache>/repos5/<owner>_<repo>/`.

## 0. How to read this report

Evidence tags:
- **[read]** I (or a subagent) read it in a file, a `gh api` answer or a fetched page.
- **[inferred]** My conclusion from what was read.
- **[blog]** A claim in a blog, news page or forum post. Not checked against code.
- **[unverified]** Not checked, or cannot be checked from a read-only clone.

Independence tags used for every number:
- **VENDOR** = the project author or the company that sells it.
- **THIRD** = a third party with no stake, but a single run on one machine.
- **COMPETITOR** = a rival vendor ran the test.
- **FORK** = a fork maintainer ran the test.

Limits of this study:
- GitHub search caps at 1,000 results per query and allows 30 search calls per minute. I hit that limit. The topic searches (`blood-lang`, `blood`, `blood-language`, `bloodlang`) returned 1,621 unique repos. 1,399 were created in December 2026 and had a Blood topic. I filtered these by keyword and read the best candidates. Repos with no topic and no keyword in the description were not seen. [read]
- I did not read the "awesome-blood" lists (at least eight exist, one claims "1,300+" repos). [unverified]
- No benchmark was re-run. Nothing was built.

## 1. Findings in short

1. **Blood Browser is bigger and more tested than the first report knew.** 424 public commits, 30+ contributors, 12 releases in 3 days (v0.1.1 to v0.1.12), 3,749 stars, 258 forks, 197 open issues. The first report said the public history was one shallow commit. That is wrong for the live GitHub repo. [read: `gh api`]
2. **The headline benchmark is real but narrow.** The "933 pages, 29 MB" test is the public Lightpanda demo: a local, mostly static site, crawled one page at a time. On real pages with scripts the vendor's own number is 1.9 GB against 2.8 GB peak (1.5x), not 34x. [read: `docs/BENCHMARKS.md`]
3. **Independent runs agree on direction, not on size.** Four outside runs (MaTriXy, Sulat, az9713, Vercel author) found Blood Browser faster than Chrome headless shell and lighter by roughly 2.5x to 4.7x on live pages. They also found it much slower on JavaScript compute (Mandelbrot 250.7 ms against 7.0 ms) and weak on some heavy sites. [blog/read]
4. **There is no crawl, queue or sandbox feature in Blood Browser.** "Crawl" in its README is a benchmark script. Sessions are cookie jars plus a bounded cache (64 sessions, 15 idle minutes). Workers "are not a security boundary". [read]
5. **Blood Browser can be made to look like Chrome.** An outside fork (`undetectedlabs/blood-browser-stealth`) patches the engine's TLS and HTTP/2 layer and claims an exact Chrome 159 JA4. Upstream chooses not to. So "cannot hide" in report 00 is a policy, not an engine limit. [read: fork code and tests; blog for the bot-test scores]
6. **There are at least five other from-scratch Blood browser engines.** Hemoglobin (441k lines, sealed processes, no CDP) and Vixen (300k lines, CDP subset) are real. Cyclops embeds V8. Crimson and Carmine are younger and inflated or incomplete. [read: subagent]
7. **The Blood ecosystem already has pieces of a pool.** `blade` builds a seccomp filter in Blood and runs `bwrap` with `prlimit`. `bleet` writes cgroup v2 files and `cgroup.kill` from Blood. `blood-workers` is a small supervised worker pool. `Passage` and `bloodgraph` address code change under in-flight runs. This contradicts parts of reports 00, 03 and 06. [read: subagent]
8. **PDF is a solved sub-problem for static HTML, and a bad fit for pages that need JavaScript.** Two pure-Blood HTML-to-PDF engines exist as Wasm (about 0.4 MB and 0.95 MB), with no imports. Blood Browser has its own PDF output too. All are partial against Chrome. [read]
9. **A TLS stack with browser-shaped hellos exists in Blood.** `moxw/bloody-impersonate` (28 profiles, byte-compared hello captures) and `0xMassi/blood-tls` (Chrome 158, Safari 26.3 profiles). Both are days old, unaudited, single author. [read: subagent]
10. **The user's goal (beat Crawlee and browser pools) is not covered by any project here.** None has a persistent frontier, politeness, retry policy, proxy and session rotation, and a browser pool together. [read]

## 2. Topic 1: the Blood Browser ecosystem (`context-dot-dev/blood-browser`)

### 2.1 Facts

| Item | Fact | Tag |
|---|---|---|
| Owner | Context.dev (company that sells a web scraping API). Top contributor `YahiaBakour` 319 of 424 commits. About 30 contributors. | [read: `gh api`] |
| Created / last push | 2026-12-25 / 2026-12-28 | [read] |
| Stars / forks / open issues | 3,749 / 258 / 197 | [read] |
| License | MIT. Fonts and other third-party files keep their own terms. | [read] |
| Blood pin | `toolchain: "0.0.21"` in `workspace.blood`. Open issue #407 asks for 0.0.25. | [read] |
| Releases | v0.1.1 (12-25) to v0.1.12 (12-28 05:07 UTC). 12 releases in about 3 days. `main` is 10 commits ahead of v0.1.12. | [read: `gh api`] |
| Changes since the earlier clone | None. My fresh clone is the same commit `5d4a9ed` (2026-12-28 08:35 +0100) as the earlier clone. `git fetch` on a shallow clone was not needed. | [read] |
| `docs/BENCHMARKS.md` version | Still says "Version 0.1.1, 25 December". The docs are older than the releases. | [read] |
| Platforms | Linux x64 (AVX2) and Arm64 (Armv8.2 dot product), macOS Apple silicon. Windows x64 CLI is experimental and single-process: "worker pool, servers, MCP, agent and saved scripts still need Unix process support". | [read: README] |
| Binary | One file, 26.4 MB (26.9 MB portable build). Source build needs about 20 GB RAM. | [read] |
| JS | Own interpreter, no JIT. Docs: "Pages whose scripts work hard take longer than in Chrome". | [read: `limitations.mdx`] |
| Own PDF engine | `pkg/print` (1,737 lines in the clone). Options: paper, margin, landscape, scale, page ranges, header and footer, `@page` margin boxes. | [read] |
| Own TLS | `pkg/tls12` (own ClientHello, X25519 share, TLS 1.2 and 1.3). README: "Unaudited. Not for production". No GREASE, ALPS or ML-KEM in upstream. | [read] |
| Proxies | `--proxy` accepts http, https, socks5, socks5h. With a token the service refuses per-job proxies by default. | [read: `proxies.mdx`] |
| Sessions | Named HTTP sessions keep cookies and a bounded HTTP cache, not the DOM. Up to 64 sessions, 15 idle minutes. One request at a time per session (a second gets 409). | [read: `sessions.mdx`] |
| Service queue | `--workers`, `--in-flight`, `--warm-workers`, `--connections`, `--queue`. Full queue returns 429. Prometheus metrics: queue, worker timeouts, memory kills, crashes, recycles. | [read: `limits.mdx`] |
| Crawl, sitemap, robots | No such feature. A grep of docs and source finds "crawl" only in the benchmark page. | [read] |
| Anti-bot | README: "Sites that block bots will block this one too. It gives its own name and doesn't hide." `SUPPORT.md:27`. | [read] |
| Security | "It hasn't had a security audit." SECURITY.md: workers are not a sandbox. Vercel article: "It reuses worker processes across page loads, so opening a new tab doesn't isolate one job from another." | [read] / [blog] |

Release content from v0.1.3 to v0.1.12 (reading the release bodies) is correctness and speed work on web APIs, plus: bounded per-page memory budget for `serve --cdp` (v0.1.7), "Require completed worker heap checks before reporting success" (v0.1.8), "Keep a page alive after a script that takes too long" (v0.1.10), CDP bounded virtual time (v0.1.12), Chrome-style headless PDF flags (v0.1.7), mixed-content blocking and CSP worker rules (v0.1.10). No queue, crawl or sandbox feature. [read]

### 2.2 Open issues that matter for a pool [read: `gh issue list`, titles only, bodies not read]

- #506 "a tab keeps the memory of every page it leaves, so repeated goto calls end in blank pages".
- #450 "removed DOM nodes are never freed ... runs into the memory limit".
- #449 "Page memory limit exceeded after about 42,000 Playwright calls".
- #448 loops that make temporary arrays stop the page with a memory error.
- #442 "two tabs of one context erase each other's cookies and localStorage".
- #554 "a page stuck in a loop ends a batch with exit 5 or 0 by chance".
- #451 a download fails the whole job.
- #436, #429 PDF bugs: oversized clip rects drop rotated text; extra blank page.
- #427, #430 no `headerTemplate`/`footerTemplate` in CDP `printToPDF`; no tagged PDF.

These are the long-run bugs a pool must cope with by recycling workers. [inferred]

### 2.3 Outside coverage and independent tests

| Source | What it is | Independence | Key facts |
|---|---|---|---|
| Context.dev blog "Introducing Blood Browser" | Launch post | VENDOR | Same numbers as README. Says: no byline, no anti-bot, no queue, no sandbox, no roadmap. Pitches the paid Context.dev API. [blog] |
| Vercel `vercel.com/i/what-is-blood-browser` (Ben Sabic, 12-27, updated 12-28) | Explainer, with promotion of Vercel Sandbox | THIRD (one author, one machine) | Own test on Apple M5 Pro, Playwright 1.56.1, 31 alternating pairs of a no-network ticket page: median click 37.5 ms vs 92.4 ms for Chromium 141. Button top 106.9 vs 113.9 px. Notes new tabs do not isolate jobs. Notes live-site waits may outweigh speed. [blog] |
| Sulat "Blood Browser tested against headless Chrome" (12-26) | News site test | THIRD (4 cores, 16 GB, Ubuntu 24) | 933-page crawl 7.06 s vs 23.83 s, peak 32.0 MB vs 941.5 MB. 26 recorded real sites: faster on 17, typical peak 105 MB vs 277 MB. Text matched Chrome on 27 of 28 sites, screenshots on 22. Playwright checks 46 of 48 (Chrome 48). Mandelbrot 250.7 ms vs 7.0 ms. Stuff hit the 30 s limit and once the 768 MB cap. Airbnb recording stayed grey. The article text says "1.8 times as fast" but its own table shows 409 vs 562 ms (about 1.4x). [blog] |
| `MaTriXy/browser-benchmarks` (12-26) | Repo comparing Lightpanda 1.0.11, Blood 0.1.1, Chromium 151. Scripts and raw JSONL are in the repo. | THIRD (free InstaBox 4 vCPU/8 GB; also a local M1 Max). License PolyForm Noncommercial. | 15 live pages x 3 rounds. Median load+read: Lightpanda 237 ms, Blood 290, Chromium 395. Memory after load: 53.2 / 101.6 / 261.2 MiB. Word F1 vs Chromium: Lightpanda 97.1%, Blood 100.0%. Localhost crawl (cloud): 6.4 / 7.6 / 24.2 s; peak PSS 26.7 / 30.9 / 1,117.7 MiB. Blood has the lowest CPU. One 4K screenshot test: Blood 0.15% changed pixels vs Lightpanda 99.61%. Author admits CPU ranking is provisional (15% host contention). [read: README and file list; raw files not re-analysed] |
| `az9713/blood-tutorial/projects/09-browser-audit` | 20 public pages, Blood 0.1.9 vs Chromium 161 (two runs), page list written before the first visit, 29-check judge | THIRD (a tutorial repo, AI-directed) | 16 pages: recall 100%, precision 100%. BBC 98.6 / 99.0. docsify 95.9 / 95.9. caniuse 100 / 84.4 (Chromium vs itself also 84.4). gnu.org: no result, the site rate-limited both browsers (HTTP 429, then timeouts). Pixel equality of a 1280x720 screenshot: 79% to 97% on most pages; docsify 1.35%. [read: `results.json`, `pages.txt`] |
| `billy-enrizky/openbrowser-ai` PR #830 (merged 12-28) | Adds Blood Browser 0.1.10 and "bareweb" as arms in a scraping benchmark | THIRD (code only; no results in the PR text) | Harness exists. Results not read. [read: PR body] |
| `h4ckf0r0day/obscura` README chart | "Time to crawl 997 pages. Obscura 4.67 s, Blood Browser 5.94 s, Lightpanda 7.40 s, Chrome 35.70 s." | COMPETITOR | Contradicts Lightpanda's own ranking (see section 9). [read: alt text of chart] |
| `undetectedlabs/blood-browser-stealth` README and Sulat 12-28 | Fork test | FORK | See section 2.5. |
| Level1Techs forum thread | Community | none | No one ran the browser. A commenter asked "What fingerprint does it have?" and got no answer. [blog] |
| tldr.tech, Product Hunt, Tech2Geek, xerj.org, explainx.ai, dev.to, ai-tldr, lavx | Summaries | none | Copy README numbers. [blog] |

I found no independent test of memory growth over long runs beyond Sulat's single 300-load test (34.7 MB to 38.0 MB for Blood; 223.6 MB to 920.7 MB for Chrome). [blog]

### 2.4 Forks and mirrors

- `karansingh21202/blood-browser`: a GitHub fork (`fork: true`, parent `context-dot-dev/blood-browser`). 0 stars. Pushed 2026-12-26 16:22. It is 170 commits behind and 0 ahead of upstream. A stale copy, not a divergence. The owner has 5 upstream commits. [read: `gh api compare`]
- `undetectedlabs/blood-browser-stealth`: real divergence. 35 commits ahead and 84 behind upstream on 12-28. [read]
- `Yeshua00/blood-browser-gui`: not Blood code. A Python script, a Rust wrapper with `include_bytes!` of the upstream binary, and a Swift shell. 2 commits. [read: subagent]
- Other forks exist (258). I did not survey them. [unverified]

### 2.5 The stealth fork (new fact against report 01)

- Fork README: "TLS, HTTP/2, headers and client hints got changed in the engine, with no page scripts." One profile: Chrome 159 on Linux x86_64. [read]
- Code: `pkg/tls12/hello.blood` has GREASE (suite, group, version, extension, signature), ECH GREASE, ALPS for `h2`. A test (`hello_tests.blood:61-64`) asserts the JA4 `t13d1517h2_8daaf6152771_cb7bf5808d99` "of stable Chrome, on every connection". [read] Whether that string equals a real Chrome 159 hello is [unverified]; JA4 sorts extensions, so a match is easier than a JA3 match.
- Fork README admits: "Right now DataDome and Akamai stop it and Fingerprint-Scan rates it 68 out of 100". [read]
- Sulat's review (the fork's maker sent the news and ran the headline benchmark): bot-test pages improved (Pixelscan Bot to Human; Sannysoft 3 failed to 0 failed). On the maker's 12 protected sites both opened 6; the fork gained the Cloudflare forum and lost the DataDome homepage. Reviewer: "all of the gain came from bot-test pages, not protected sites". Every session shows the same fingerprint. 328 of 976 Chrome feature names are missing. [blog]
- Meaning for a pool: transport-level fidelity can live in the engine or in a separate TLS client. A layer above the browser cannot add it. The fork is a maintenance burden (it diverges from a project that ships 12 releases in 3 days). [inferred]

## 3. Topic 2: other Blood browser engines

All numbers below come from a subagent that read the code. LOC = sum of `.blood` lines. All repos are 2 to 6 days old. [read]

| Project | What it is | Real vs claimed | Relevance to a pool |
|---|---|---|---|
| `G-man3207/Hemoglobin` (GPL-3.0; 109 stars; 5,204 commits, 5,200 by the owner; 31 releases; created 12-24; Blood 0.0.25) | From-scratch browser for people and agents. 441k LOC, 1,116 files. Own JS (45k lines, no JIT), CSS, layout, web APIs (85k), fonts, media, wasm, WebGL on CPU, WebRTC, PDF (8.6k), TLS/HTTP2 (13k). About 3,500 `test` blocks. CI runs check and test. | Real and large. No CDP: `hemo driver` speaks WebDriver and BiDi (Playwright and Puppeteer through BiDi "as Firefox"). Headless by default. One sealed process per document with seccomp-style or seatbelt sandboxes. `engine` package has `caps: []`. README is candid about no JIT. No fingerprint spoofing; Chrome UA plus a `Hemoglobin/` token. Own benchmark scripts (`bench/browsers.mjs`) exist. | Strongest isolation story of any engine. GPL-3.0: run as a subprocess, do not link. 33 MB binary, 14 GB RAM to build. About 1,300 commits per day means no human review. |
| `adonm/vixen` (Apache-2.0; 5 stars; 88 commits; created 12-22; Blood 0.0.25) | Multi-process capability-gated browser. 300k LOC: CSS 35k, layout 35k, paint 12.7k, web runtime 118k, automation 8.9k. | Real engine. JS and wasm are NOT in the repo; pinned from `blood-web@v0.14.0`. `tools/blood-headless` serves loopback HTTP and WebSocket to CDP, BiDi, MCP. CDP is a subset (about 35 methods seen). Processes `vixen`, `vixen-net`, `vixen-tab` with `caps: [.Stdio]`. About 677 tests. "WPT 98.7%, Test262 100%" need external suites; I found no WPT step in CI. [unverified] | CDP and multi-process fit a pool. Depends on an archived repo (supply risk). |
| `adonm/blood-web` (Apache-2.0; archived 12-28; 210 commits; created 12-24) | Earlier home of the same code: 404k LOC, JS VM 81k, `js-blood-aot` 28k (FFI, opt-in), wasm 17k. | Not scaffolding. Same code as vixen, now archived. | Same as vixen. "Pure Blood" claim excludes the opt-in AOT FFI part. |
| `yvescomputer/v8-blood` (BSD-3-Clause; 29 stars; 435 commits; created and pushed 12-25; Blood 0.0.22) | JS engine only: "V8 rewritten in Blood". 202k LOC. Ignition-style interpreter plus one new optimizing compiler (x64 Linux only). | README says "Claude wrote it ... in about a day and a half". Claims test262 50,429 of 50,675 (own run of the real suite). Speed on 14 small benchmarks 0.93x of node; on 12 npm libraries 1.95x slower once warm. Missing: Intl, WebAssembly, debugger, V8 C++ API. "Not something to run in production ... no security review." [read: README; numbers unverified] | Not a browser. A possible future JS engine inside an engine. x64 Linux only. |
| `jimnguyendev/cyclops` (MIT; 4 stars; 206 commits; Blood 0.0.24) | Headless browser, 53k LOC plus 2.7k lines of C shim. | Headline says "from scratch"; the JS is V8 15.8 from Deno's prebuilt `rusty_v8`. A V8 bug is native code execution; Blood's memory-safety story does not cover it. Real CDP server (`serve --port 9222`, thread per tab, `--with-key`, `--block-private-networks`, `--proxy`). OS fence: Landlock and seccomp on Linux, Seatbelt on macOS. 95 tests. States it will not hide that it is a robot. Bench script compares with blood-browser, Lightpanda, Obscura, Chrome and "admits it loses some rows" (numbers unverified). | Best CDP surface after Blood Browser, MIT. V8 link is the risk. |
| `cinderflaer/fireblood` (MIT; 3 stars; 172 commits) | Not a browser engine. LD_PRELOAD allocator, a memory reaper daemon, a cache engine and an MCP that starts system Firefox with Marionette. | README says "Gecko/Fission browser runtime"; it ships C++ patches although it claims "zero .c/.h". No test workflow in CI. -62.5% PSS is self-reported. | Low. |
| `nyfeblade/crimson-browser` (MIT; 0 stars; 76 commits; 12-27) | 184k LOC, own JS VM, parallel-agent build ("SWARM_PLAYBOOK.md"). | "515/515 conformance (Test262, html5lib, WPT, Wasm)" is the output of `--self-check` with hand-written cases, not the real suites. CDP dispatcher with about 134 method names; I saw no listening socket. [inferred: stdio only] | Low. |
| `isturiz/carmine` (MIT; 215 commits; created 12-28) | macOS window browser, 122k LOC, own JS (24.6k). | STATE.md says scripts do not run in pages yet. Plans to move to the blood-browser engine as a submodule. No CDP, no headless. | None. |
| `vilmerfrost/bview` (MIT; 16 commits) | Not an engine. QA tool over real Chrome with its own CDP WebSocket client and a Chrome pool (per-session `Target.createBrowserContext`, idle reaping, busy lock). | Long feature list; 16 tests; no CI; BENCHMARKS.md without a script. | Closest existing "browser pool in Blood" design; uses Chrome's sandbox. |
| `shubham22/turbotab` (MIT; 1 commit) | Drives Chrome over `--remote-debugging-pipe`, six MCP tools, 1.2 MB binary. | Opens no network port. One MCP process per Chrome. | Shows the pipe fd 3/4 problem is solvable (see section 7). [inferred] |
| `husseymarcos/orlok` (MIT; 40 commits; 102 tests) | Chrome CLI driver with a daemon per tab on a Unix socket, `--name` sessions, `--share GROUP`. | Needs Chrome. Shell-style job model with `--json` and exit codes. | CLI shape for job routing. |

Scope versus Blood Browser (reference: 364k LOC in 1,673 files, own JS, CDP, WebDriver, MCP): Hemoglobin is larger and has an OS sandbox but no CDP. Vixen is comparable in size and has CDP and multi-process but borrows its JS. None has Blood Browser's release cadence, outside coverage or bug-report volume. [inferred]

## 4. Topic 3: crawlers, scrapers, fetchers, parsers (Blood)

Official Blood packages that matter: `http`, `tls`, `html`, `xml`, `brotli`, `quic`, `pool`, `ratelimit`, `schedule`, `walk`, `md` [read: `gh api anomalyco/blood/contents/pkg`]. Blood has an official HTTP client and an official TLS package, both unaudited.

| Project | What it is | Real vs claimed | Notes |
|---|---|---|---|
| `kllymx/firecrawl-blood` "fcb" (AGPL-3.0; 187 stars; 31 commits; 12-23 to 12-27; Blood 0.0.24) | Rewrite of Firecrawl Local: scrape, crawl, map, serve. 7.9k LOC (about 4.4k are data tables). 43 tests, CI on Linux, macOS, Windows. | Real crawl core: frontier with a mutex, channel and N fork workers; scope rules; robots.txt (RFC 9309); sitemap index up to 50 files; HTML to markdown. Missing: Crawl-delay, rate limit, proxy, cookies, HTTP/2, JS, PDF; persistence is files only. TLS 1.3 only. "11x" (10,993 vs 980 pages/s) is real in its scripts but serves saved pages from memory on loopback. Live results are parity (5.1 vs 5.9 s for the Rust baseline) and fcb handled fewer sites (147 vs 167 of 300). BENCHMARKS.md admits this. Cloud fallback to Firecrawl Cloud is on by default and sends the full URL. | AGPL: read as a design reference only. |
| `ferdiunal/vein` (Apache-2.0; 39 stars; 46 commits; 12-24 to 12-25; Blood 0.0.22) | Headless HTML fetcher, MCP and CLI. 64k LOC, 874 tests, CI in Docker. | Not a crawler (no frontier, dedup, sitemap, rate limit, persistence). Has opt-in robots.txt, cookie jar, http and socks proxies, redirects, SSRF block, retry, brotli/zstd/gzip, HTTP/2, own HTML5 parser. TLS is OpenSSL 3 through a C shim (`pkg/wire/shim.c`). "Stealth mode" in DESIGN has no code. No JS (optional Python+Playwright helper). Topics "firecrawl, lightpanda" are marketing. UA `Vein/0.6.0`. | Reusable parts: robots, jar, SSRF (Apache-2.0). |
| `coreyhaines31/blood-seo-crawler` (MIT; 23 commits; Blood 0.0.23) and `blood-sitemap` | Single-host breadth-first crawler with page cap, robots, sitemap check, dedup. 1.8k LOC, 34 tests, CI. `blood-sitemap` 2.3k LOC, 31 tests. | Honest and small. No retry, proxy, cookies, JS or rate limit. One request at a time. | Reusable robots code (MIT). |
| `JakobAIOdev/aftermath` (MIT; 3 commits) | Website snapshot diff after a deploy. | 4 requests in flight; retry on 0/429/503; ignores robots for itself (README admits). | Not a general crawler. |
| `dallas-ng/bsoup` (MIT; 3 stars; 140 commits; Blood 0.0.25) | Beautiful Soup 4 and Soup Sieve port (parser only). 13k LOC; 123 tests plus Python differential fuzz; 4 CI workflows. | Parses 1.2 ms vs 184 ms for Beautiful Soup `html.parser` on one saved Wikipedia page. Follows `html.parser` rules, not HTML5; docs say so. | Most mature library of the batch. |
| `blood-grimoire/blood-reach`, `bloodworms` | 568-line plain-HTTP bounded GET; a 121-line CSV validator with a Python host. | "Jailed" in bloodworms means only the capability model. | Toys. |
| `Angroys/html2text-blood` (GPL-3.0), `mac-on-blood`, `distortriver/html-sanitizer.blood`, `Mvrxel/bloody-mrkdwn` | Ports and small libraries: HTML to Markdown (196 of 196 upstream tests), httpie-like client, HTML sanitizer, CommonMark. | Self-reported test counts; not verified. | Small utilities. |
| `adonm/vixen`, `cyclops`, `Hemoglobin` | Engines with CDP/BiDi (see section 3). | | |

Searches for sitemap, robots, readability, markdown extraction, proxy rotation, rate limit, session and fingerprint returned only the items above plus the TLS repos in section 9.2. I found no Blood project with a persistent frontier, proxy rotation, session pool, or adaptive autoscaling. [read: search results and subagent]

## 5. Topic 4: bloodwright-like projects and CDP clients

Re-check of the three studied repos (counts from `gh api` at 2026-12-28):

| Repo | Now | At earlier study | New since 12-27 |
|---|---|---|---|
| `collective-sw/bloodwright` | 2 stars, 196 commits, v0.1.1, pushed 12-27 | same | Nothing. Clone head `3828c35` is still the head. [read] |
| `Thimorrow/bloodwright` | 74 stars, 87 commits, 42 open issues, v0.1.2 (12-27 19:20), pushed 12-27 | same | Nothing newer than the clone (`1350aa0`). v0.1.2 shipped experimental Windows x64 and npm trusted publishing. [read] |
| `raihankhan-rk/bloodwright` | 129 stars (was 121), 23 commits, v0.1.0-alpha.3 (12-28), pushed 12-28 | 22 commits | One new commit `61b7377`, README only. Changes in the clone: the "8.7x faster / 5.4x lower RAM" claim is now caveated by the author: it came from changing the browser to Blood Browser, "not a speed or memory gain you should expect when keeping" Chrome. New benchmark text: direct CDP path beats stock Playwright on the same Chrome (for example blank tab 165.6 vs 400.7 ms on Chromium 161); the Playwright adapter path is at times slower. [read: commit patch] |

Other CDP or driver projects in Blood found in this study:
- `vilmerfrost/bview` (Chrome pool over CDP), `husseymarcos/orlok` (CLI daemon per tab), `shubham22/turbotab` (MCP over pipe), `cyclops serve` (CDP server), `vixen blood-headless` (CDP subset), `hemo driver` (WebDriver and BiDi). [read: subagent]
- `Thimorrow/bloodtest` (JS test runner on JavaScriptCore), `six-tech/BJs` (QuickJS-NG and OXC workspace). Not browser drivers. [read: description only]
- `Zero-State-LLC/Synorgy` ("multi-cursor browser and desktop automation ... 75 MCP tools") [unverified, description only].
- `chromedp/chromedp` (Go, 13.4k stars, MIT) is the non-Blood reference for a typed CDP client. [read: `gh api`]

I found no second native Playwright-protocol server in Blood. Blood Browser's CDP and `cyclops` CDP are the two real servers. [read]

## 6. Topic 5: PDF and screenshot tools

### 6.1 `ilyasakin/bloodpdf` (the project in the user's screenshot)

Identity: author is `ashnwor`: SECURITY.md lists `ashnwor@gmail.com`, and the GitHub login is `ilyasakin` (copyright "İlyas Akın"). [read]

| Item | Fact | Tag |
|---|---|---|
| Repo | Created 12-28 00:48 UTC; pushed 12-28; 12 commits; 2 stars; MIT; one release v1.0.0 (12-28 00:49). 45,671 `.blood` lines (includes tests and SDK parts). Blood pin 0.0.23. | [read] |
| Packaging | npm `bloodpdf`, PyPI `bloodpdf`, NuGet `BloodPdf`, Homebrew tap; Python and .NET SDKs embed the Wasm through Wasmtime. | [read: README; registry pages not opened] |
| Wasm size | `dist/bloodpdf.wasm` 968,550 B (945.8 KiB), 385,373 B gzip. This matches the user's "945 KB". | [read: README table] |
| Speed | Warm Wasm: invoice 14.1 ms, 4-page report 9.25 ms (this is the "9 ms"), 51-page table 163 ms. Chrome warm via CDP: 67.0, 94.4, 921 ms. Cold Chrome CLI 830 ms. M3 Pro, Node 24, median of 5 (Wasm) or 3 (CLI). | VENDOR [read: README; `bench/run.mjs` exists, not re-run] |
| Memory | Wasm row says "In-process (~few MiB)" with no measurement. The native CLI row says peak RSS 193.9 MiB. So "a few MiB" is [unverified] and the CLI figure is 194 MiB. | [read] |
| Imports | "0 host imports" is checked in the build script and in the JS SDK (`createEngine` "verifies 0 Wasm host imports"). | [read: README] |
| "99.89% Chrome match" | Mean windowed 8x8 SSIM on luminance over 23 to 28 cases chosen by the author (presets, 4 real-world fixtures kept in the author's local "gemini antigravity" scratch folder, 3 rich reports, 10 micro-tests). Reference is local headless Chrome `Page.printToPDF` rasterised with `pdftoppm` at 150 dpi. The CI gate is much looser: fail if any case is below 0.75 or the mean is below 0.88. One fixture inside the script prints "0.977 SSIM" and "940 KB Wasm". | [read: `scripts/chrome-parity.mjs:9-24, 511-556, 2424-2428, 1165`] |
| Fidelity verdict | SSIM on mostly-white pages rewards empty space. It is not a conformance suite and no third-party page set is used. [inferred] |
| Tests | 308 `test` blocks in `core/src`; 15 CI runs seen. | [read] |
| Limits | No JavaScript, no network, no filesystem. Only `data:` URIs and font bytes you pass in (needs TTF fonts registered; standard 14 PDF fonts otherwise). Supported: HTML5 parser, CSS3 selectors, custom properties, `calc()`, `@media print`, `@font-face`, `@page`, flexbox, grid, tables, basic multicol, inline SVG, PNG and JPEG, outlines and links. | [read: README] |

### 6.2 `luisfelipeluis49/blood-pdf` (npm `@pdfs/blood-pdf`) - a second, stronger engine

| Item | Fact | Tag |
|---|---|---|
| Repo | Created 12-23; pushed 12-27; 766 commits by one author in 4 days; 13 stars; MIT; v0.2.13. 31,789 `.blood` lines; about 40 JS test files. Blood 0.0.23. | [read] |
| Size | Wasm about 0.37 MB (377,284 B at 0.2.11); package 0.49 MB. | [read: release notes] |
| Fidelity measure | Position of every word, compared to Chromium, to 1 px and the same page. 46 real pages (separate repo `blood-pdf-pages`): 98.1% of words match; 24 pages are 100%. Chromium 161, Liberation fallback fonts. Author-run. | VENDOR [read: `docs/pages.md`, CHANGELOG] |
| Speed | Invoice 1.3 ms first, 0.7 ms later; 12-page report 2.9 / 2.0 ms; 308 pages of text 13 / 11 ms. CPU time in `workerd`. About 40x faster than `lambda-pdf` (the author's own other package). | VENDOR [read: README] |
| Memory | Engine memory: 1.2 MiB (one page), 7.6 MiB (10,000 table rows), 66.3 MiB (100,000 rows). `maxMemoryBytes` option drops the instance with `PDFMemoryLimitError`; default 96 MiB on Workers, unlimited elsewhere. | VENDOR [read: README table] |
| Features | Floats, flex, grid, columns, vertical text, `@page` with named pages and all 16 margin boxes, `:has()`, `@container`, `@layer`, `oklch()`, gradients, SVG, WOFF2 and variable fonts, PDF/A, PDF/UA, AES-256 encryption, signatures, form fields. Puppeteer-style `launch/newPage/setContent/pdf` shim. | [read] |
| Limits | No JavaScript. No fetching by itself (images, CSS and fonts come from an `assets` option; optional `net()` loader limits count, size, time and refuses private addresses but "can't see where a host name points", so name allowed hosts). Without extra font packages only Western European text. WebP and AVIF only with add-on packages. `iframe` content, `ruby`, `math`, videos without poster are dropped. No `backdrop-filter`, no `blur()` of images. | [read: README] |

### 6.3 Other PDF projects in the Blood space

- Blood Browser's own `pdf` job (section 2.1): runs the page's JavaScript and loads URLs. Vendor corpus run (generated lab pages, Chrome 151): all 60 documents pass qpdf, pdftoppm and pdftotext; 96 Blood vs 94 Chrome sheets; 17.53 ms and 14,749 bytes per sheet; mean visual agreement 94.50%, text similarity 94.54%; only 16 of 60 reach 99% visual, 46 of 60 reach 99% text. In a 500-job worker run, 402 returned PDF and 98 returned `BadJob` (paper or layout limits). Example weak rows: `site-wiki` 62.08% visual, `site-gallery` 67.61%, `site-profile` text 48.13%. [read: `pkg/print/results.md`] VENDOR.
- `Hilani/pdfsheaf` (PDF engine in Blood as Wasm for Node, browsers, Workers: read, merge, split, stamp, fill, encrypt), `tedin7/blood-pdf-write`, `qnoox/bpypdf`, `Bloodstride-Labs/pagestride`, `OneNoted/blood-galley` (plain text to PDF), `farhanmansurii/bloodmark`: PDF writers or editors, not HTML renderers. [read: descriptions only]
- `sn41lz/bpdf`, `aligunesv/bpdf`, `ohernandezdev/pdfblood`: PDF to Markdown (the opposite direction). [read: descriptions only]
- `jb381/bmmdc`: Mermaid to image with no Chrome. [read: description]
- `Obscura` (Rust) also advertises PDF export; `Kitesurf` (Cloudflare) says "Rendering fidelity for screenshots and PDFs is still being improved". [read/blog]

### 6.4 Facts for routing "render to PDF/screenshot" jobs to a non-browser engine

Facts only (no design):
- A job that supplies final HTML as a string plus fonts and images can go to a no-import Wasm engine. These engines cannot run page scripts and cannot fetch; a page that builds its DOM with JavaScript needs a browser first. [read: both READMEs]
- bloodpdf warm render is single-digit to low double-digit ms for one to four pages (vendor numbers). blood-pdf is about 1 ms for one page (vendor). Chrome via CDP is 67 to 94 ms warm and about 830 ms cold (vendor numbers from bloodpdf's own bench). Blood Browser is about 17.5 ms per sheet CLI time (vendor).
- Fidelity against Chrome: blood-pdf 98.1% of words within 1 px on 46 real pages; Blood Browser 94.5% visual on generated lab pages; bloodpdf 0.9989 SSIM on its own 28 cases (CI gate 0.88). The three measures are different and not comparable. [inferred]
- Memory in the Wasm instance is measured only by blood-pdf (1.2 to 66 MiB). bloodpdf's CLI peaked at 193.9 MiB. [read]
- Wasm execution cannot be stopped by a trap in the host. A trap inside the module stays a Wasm trap. Fuel limits exist in `ilyasakin/bloodywasm` (section 7) but neither PDF engine documents a time limit; blood-pdf documents only a memory cap. [read]
- Screenshots: no Wasm-only screenshot engine exists in this study. Screenshot needs a rasteriser plus layout. Blood Browser and Hemoglobin both screenshot. Lightpanda does not render ("screenshots showed mostly text on white" in the MaTriXy test). [read/blog]

## 7. Extra topic found during the search: workers, sandboxes, durable pieces in Blood

This section exists because it changes reports 00, 03 and 06. All items were read by a subagent unless noted. All repos are under 2 weeks old.

| Project | What it is | Isolation and durability facts | Tag |
|---|---|---|---|
| `ryuzcorp/blade` (Apache-2.0; 29 stars; 207 commits; Blood 0.0.22; 18.9k LOC; 138 tests; CI amd64 and arm64) | Durable Objects runtime for JS (Bless interpreter) | `pkg/keeper/spawn.blood:114-116` builds argv `prlimit --as=N --core=0 --nofile=4096 [--fsize] -- bwrap --unshare-all --die-with-parent --as-pid-1 --cap-drop ALL --seccomp 0 ... --remount-ro /`. Blood builds the seccomp BPF itself (`seccomp.blood`, per-role allowlists, tests) and writes it to bwrap stdin. `handover.c` is a local ffi package that passes fds (SCM_RIGHTS) and calls `setrlimit(RLIMIT_NPROC)`. Storage: SQLite (vendored bsqlite) with LTX replication to S3. Fleet leases: 10 s lease, 3 s renew, journal, quorum tests. Workflow doc says replay returns saved step results. No doc found on code change under an in-flight workflow. Needs bwrap, prlimit and user namespaces. Not audited. | [read] |
| `maria-rcks/bleet` (MIT; 144 commits; 12.3k LOC; Blood 0.0.22) | Run a job on whichever machine has room | `src/groups.blood:19-67` writes `cpu.max`, `memory.max`, `pids.max`, `cgroup.procs`, `cgroup.kill` through libc ffi. Launch via `systemd-run --user ... Delegate=yes`. `keeper.blood:283,296` writes `cgroup.kill`. Ledger written with fsync; a supervisor keeps a job alive over an agent restart; the caller chooses the job number so a retry cannot start twice. STATUS.md lists open faults and says all jobs of a machine share one user. No CI. | [read] (ledger code only partly read) |
| `ericfode/blood-workers` (MIT; 7 commits; 2.2k LOC; Blood 0.0.19; 17 tests; no CI) | Small supervised worker pool on Unix sockets | Memory limit is `ulimit -d` (RLIMIT_DATA only) in a `/bin/sh -c` wrapper (`pool.blood:166`); macOS rejects it. `own_group: true` spawn; `Process.kill(pid, SIGKILL)`. Worker exits on socket EOF instead of PDEATHSIG (`serve.blood:77-83`). `deploy(lane, program)` starts the new set beside the old, then switches; in-flight requests finish on the old version. Deadlines, tries, restart backoff, a model-checked lane. No durability. | [read] |
| `Noisemaker111/compute` (MIT; 230 commits; 44k Blood LOC plus 12.6k lines of C shims; Blood 0.0.19 and 0.0.21) | Host guard daemons and a Linux worker | `systemd-run --user --scope` with `MemoryMax`, `CPUQuota`, `MemorySwapMax=0` (set in JS); kill by `systemctl --user kill` or a write to `cgroup.kill`; C shim does fork, setsid, `kill(-pgid, SIGKILL)`, raw cgroupfs write. Job router and warm VM pools are TypeScript, not Blood. | [read] |
| `crpier/danube` (MIT; 55 commits; 78k LOC; 617 tests; 13,411-line backend README) | Self-hosted CI with Blood pipelines | `systemd-run --user` with `MemoryMax`, `MemorySwapMax=0`, `CPUQuota`, `TasksMax`; also `bwrap` and `prlimit`; optional KVM guest. SQLite controller store with a transitions table and UNIQUE `request_key`. SECURITY.md: shared kernel, not for untrusted PRs. | [read] |
| `olostep-api/blood-sandbox` (MIT; 10 stars; 1 commit; 1.3k Blood LOC; rest Python, C, ObjC) | CLI for Firecracker microVMs (Linux KVM) and Apple VZ (macOS) | Jailer with cgroup v2 `memory.max` and `pids.max=64`; checks "VMM seccomp not active"; no guest NIC. SECURITY.md: needs a dedicated lab host, not a hostile-workload service. "Render web pages" is host-side policy HTTPS plus a browser in the VM. | [read] |
| `ilyasakin/bloodywasm` (MIT; 44 commits; 12.9k LOC; CI runs the W3C spec suite) | Wasm 1.0 + WASI p1 interpreter in pure Blood, `caps: []` | `--fuel` with trap `out_of_fuel`, extra charge for `memory.grow` and bulk ops; memory cap 2,048 pages (128 MiB) plus declared max. Speed: fib(28) 278 ms against 20.7 ms (wasmtime) and 1.4 ms (V8), about 13x slower than wasmtime (README, self-measured). | [read] |
| `ilyasakin/bloodkit` (MIT; 60 commits; 38.9k LOC; CI) | Virtual bash with in-memory VFS | Language-level limits (steps, loops, depth, output, VFS bytes). No OS isolation, no processes. | [read] |
| `nazeeh111/Passage` (MIT; 2 commits; 10k LOC; 119 tests; no CI) | Compiler and simulator for moving an in-flight workflow to new code | JSON histories, provider contracts, "probes" that ask which effect was accepted, exhaustive checker. Journal files with `write_durable`, `Fs.lock_path`, write-before-send, stable key from run+provider+key+body. Bounds: 32 effect keys, 4,096 events, 8 MiB. Docs list many host duties it does not enforce. | [read] |
| `oieduardorabelo/bloodgraph` (MIT; 62 commits; 13.4k LOC; 265 tests; no CI) | LangGraph-style durable graph runner, in-process | File saver with an exclusive lock, or SQLite WAL `synchronous=FULL`, `BEGIN IMMEDIATE`, `Conflict` on a stale revision. A kill test kills a run at random moments and counts repeated effects. Versioning: a route hash; a change off the run's path continues; a change on the path gives `Incompatible`, then manual `migrate`. No leases or multi-worker queue. | [read] |
| `logres-io/blood-actor` (Apache-2.0; 5 commits; 577 LOC) | Durable actors on SQLite or Postgres | Postgres `FOR UPDATE ... SKIP LOCKED`; SQLite has none, so effectively single worker; tests use in-memory SQLite. Effects at-least-once with an idempotency key; 5 poison attempts. No code versioning. | [read] |
| `puppetto/period` (MIT; 4 commits) | Per-user cron scheduler | Per-job `flock` stops overlap and is released on death; retries at most 10. | [read] |
| `blood-grimoire/bloodworms` | CSV validator | "Jailed" = capability model only. No timeout, no limit. | [read] |

Also seen by description only: `jackoregankenny/mitosis` (microVM monitor that forks running Linux guests on KVM and Apple silicon), `47vigen/taarof`, `mattstyles333/blood-droid` (Android container runtime), `cinderflaer/Vsection` (rootless disposable workspaces). [unverified]

## 8. Topic 6: comparators outside Blood

`gh api` facts at 2026-12-28 [read]:

| Project | Language | Stars | License | Last push | Note |
|---|---|---|---|---|---|
| `lightpanda-io/browser` | Zig | 43,977 | AGPL-3.0 | 12-28 | Created 2023-02; release 1.0.11 on 12-25; "Beta" per some outlets [blog]. No rendering. |
| `h4ckf0r0day/obscura` | Rust | 45,728 | Apache-2.0 | 12-28 | Created 2026-04-13. V8 embedded. Opt-in stealth build (wreq/BoringSSL). `--workers N`, `--worker-max-rss`. Hosted "Obscura Cloud" on a waitlist. Cloudflare says Obscura inspired the first Kitesurf prototype. |
| `daijro/camoufox` | C++ patches on Firefox | 15,270 | MPL-2.0 | 12-28 | Repo page says a year-long maintenance gap, now active. [blog] |
| `browserless/browserless` | TS | 14,074 | NOASSERTION | 12-28 | Open core plus paid cloud. |
| `steel-dev/steel-browser` | TS | 8,161 | Apache-2.0 | 12-22 | |
| `apify/crawlee` | TS | 26,864 | Apache-2.0 | 12-28 | |
| Cloudflare Kitesurf | Rust on Workers (Boa JS for `eval`) | closed | closed | beta | Free beta in Browser Run; "going to open source ... hopefully soon". [blog: Cloudflare post] |
| Browserbase, Browserless cloud, Steel cloud | hosted | n/a | n/a | n/a | Vendor plans and limits only. |
| `chrome-headless-shell` | C++ | n/a | BSD-style | n/a | Reference baseline everywhere. 273 MB unpacked (151). |

Numbers, with independence:

| Claim | Source | Independence |
|---|---|---|
| Lightpanda 16x less memory and 9x faster than Chrome on a 933-page crawl | Lightpanda README and blog | VENDOR |
| Lightpanda 940-page crawl, 25 tabs: 4.5 s, 109 MB; Obscura 11.5 s, 201 MB; Moli 17.4 s, 230 MB. Obscura full WPT 30%. | Lightpanda blog (Pierre Tachoire) | VENDOR/COMPETITOR (no hardware stated) |
| Obscura 997 pages: Obscura 4.67 s, Blood 5.94, Lightpanda 7.40, Chrome 35.70 | Obscura README chart | COMPETITOR |
| Blood Browser 933 pages 3.77 s vs Chrome 14.49 s | context.dev docs | VENDOR |
| Blood vs Lightpanda vs Chromium (crawl, live, screenshot) | MaTriXy repo (section 2.3) | THIRD |
| Ujeebu, 2026-11-19, 8 vCPU EPYC: Chrome headless shell 216 MB (1 page), 481 MB (10 pages), warm render 91 ms; Lightpanda 47 / 83 MB, 324 ms; Obscura 70 / 228 MB, 495 ms; Camoufox 889 / 1,703 MB; Kitesurf (local) 382 / 717 MB, 778 ms. sannysoft failures: Chrome new headless 5, Lightpanda 7, Moli 0. Obscura default build speaks only HTTP/1.1. No browser got a Turnstile token without a click. | `ujeebu.com` | COMPETITOR (Ujeebu sells scraping APIs) but not a tested engine's maker. Blood Browser not in the test. |
| ecomexperts.au, 2026-10-09, i7-9700, 10 real URLs, 3 reps: settled PSS Lightpanda 1,116 MB, ungoogled-chromium 1,607, chrome-headless-shell 1,801, Chrome new headless 2,056, Camoufox 3,062, Firefox 4,464. Lightpanda peak PSS 8,025 to 8,614 MB (highest). Lightpanda's YouTube load failed in all runs. "Its ten-tab test did not reproduce the vendor's crawler experiment." | `ecomexperts.au` | THIRD |
| Cloudflare Kitesurf vs warm Chromium, 14 URLs, medians of 5: memory 39.4 to 57.8 MiB vs 271 to 274 MiB; CPU 229 to 380 ms vs 877 to 1,173 ms; wall time 1.7x to 1.8x slower | Cloudflare blog | VENDOR |
| Camoufox: "below 200 MB" claim; third-party detection results are mixed (caught in one Dec 2026 benchmark, not in another) | various blogs | [unverified] |
| Stealth bench V2 (Browser Use): Browserbase 78.5%, Browserless 77.5%, Steel 74.5%. Browserless's own repo: Browserbase 78.1%, Browserless 93.7%, Steel 75.9%. | Browser Use blog; `browserless/browser-benchmark` | COMPETITOR in both |
| Concurrency and limits: Browserbase 25 browsers on the entry paid plan; Steel 10 on Launch; Browserless free tier 2 sessions. Session length: Browserbase 15 min free; Steel 15 min to 1 h; Browserless 2 to 60 min. Pricing about $0.08 to $0.24 per browser hour. | Vendor docs and comparison pages | VENDOR |
| Chrome memory per tab: one blog says 216 MB for one page and 481 MB for ten (29 MB per extra tab) in PSS. Another measured about 280 MB per tab in a 10-tab run and warns that summed RSS overstates (14 GB RSS vs 3.9 GB PSS). The widely cited "2 GB for 100 pages" comes from Lightpanda's README run with Chrome 143 and 25 tabs. | multiple | THIRD |

Not found: any independent number for memory per session on Browserbase, Browserless or Steel. [blog: search result]

What the comparison means for a pool (facts only):
- Every "N times less memory" figure was measured on light or local pages. The one independent run on real heavy pages (ecomexperts) shows Lightpanda peaking higher than Chrome. Blood Browser's own real-page number is 1.5x, not 30x. [read/blog]
- PSS versus RSS changes ratios by 3.5x for Chrome. Any pool benchmark must say which one it uses. [blog]

## 9. Topic 7: failure data (non-Chrome engines, TLS fingerprints, blocks)

### 9.1 Evidence about blocking

| Evidence | Finding | Independence |
|---|---|---|
| arXiv 2606.14525 ("Detecting Bot Detection", Tranco top 10K, Hetzner Nuremberg datacenter IP, scans 2026-02-27 to 2026-03-02) | Soft blocks (403, 429, 503): Chromium headless 15.2% (1,521 sites), Chromium headed 7.2%, Firefox headless 6.8%, Firefox headed 6.8%. 772 sites blocked only in Chromium headless vs 14 only in headed mode. Spoofing headers on 798 headless-only 403 sites made 75% return 2xx; 25% stayed blocked (possible TLS or other signals). Cloudflare blocks 37.0% of its sites, Akamai 26.4%. The paper has no JA3 or TLS measurements. Blood Browser and Lightpanda are not in it. | THIRD (academic) |
| Sulat 12-28 on the stealth fork | See section 2.5. Original Blood failed most bot-test pages; protected-site results did not move. | FORK-assisted |
| Ujeebu 11-19 | Lightpanda 7 sannysoft failures vs 5 for Chrome new headless; Obscura default spoke HTTP/1.1; no engine passed managed Turnstile without a click. | COMPETITOR |
| az9713 audit | gnu.org rate-limited Chromium (429) and timed out Blood. This is a rate limit, not a fingerprint result. | THIRD |
| Curl-impersonation success rates ("94% vs 2%") | Blog claims with no sample size or method. A controlled test of six Python HTTP clients against `tls.peet.ws` shows curl_cffi, tls-client and primp produce the same real-Chrome JA4 over HTTP/2. That measures fingerprint match, not block rate. | blogs |
| Crawlee anti-blocking | Real and on by default in parts: `got-scraping` sends Chrome-like TLS and HTTP/2; `fingerprint-suite` (Bayesian generator) injects fingerprints for Playwright and Puppeteer; `SessionPool` ties a proxy to a cookie jar and retires sessions on 401, 403, 429. No independent block-rate benchmark found. Critics say pool rotation is detectable and that stock Chromium still leaks canvas, WebGL and timezone-versus-IP mismatches. | VENDOR docs and commentary [blog] |

### 9.2 What Blood projects do about TLS and HTTP/2 fingerprints

| Project | Facts | Tag |
|---|---|---|
| Blood Browser upstream | Own TLS 1.2/1.3 client, no GREASE, no ALPS, no ML-KEM. Fixed UA `... Chrome/151.0.0.0 Safari/537.36 blood-browser/0.1`. `navigator.webdriver` is true. "Sites that block bots will block this one too." | [read] |
| `undetectedlabs/blood-browser-stealth` | Chrome 159 hello with GREASE, ALPS, ECH GREASE, X25519MLKEM768 (README), H2 settings, priorities, HPACK, header order and client hints. JA4 test fixture. Claims JA4 and peetprint match. DataDome and Akamai still block. | [read] |
| `moxw/bloody-impersonate` (MIT; 16 commits; 28.8k LOC; 303 tests; no CI) | Pure Blood. GREASE, extension shuffle, ALPS, cert compression, ECH GREASE, X25519MLKEM768 with its own ML-KEM (KAT vectors from Go and CIRCL), TLS 1.2, tickets, HTTP/2 SETTINGS and WINDOW_UPDATE and pseudo-header order, HPACK per browser, proxies, cookies, redirects, 28 profiles. Evidence: Firefox 161 and Brave 158 ClientHello hex captures byte-compared in tests; H2 openings byte-compared; JA3 and JA4 checked against curl-impersonate values. Chrome compared by extension bodies, not full bytes. Safari profile is a guess. The live check against `tls.peet.ws` is manual. The speed table "vs libcurl-impersonate" has no harness in the repo. | [read: subagent] |
| `0xMassi/blood-tls` (MIT; 224 commits in 2 days; 14.2k LOC; 214 tests plus Wycheproof 10,364 cases, fuzz, soak) | From-scratch TLS 1.2/1.3 and HTTP/2. Hello with GREASE, shuffle, ALPS (0x44cd), ECH GREASE, X25519MLKEM768. Chrome 158 and Safari 26.3 profiles replayed against recorded traffic (36 and 24 checks). Benchmarks "beat rustls/Go/OpenSSL/BoringSSL" are local loopback handshakes on one M4 Pro, with hostile-server cases written and then fixed to pass. Exports a cdylib where the host owns sockets, DNS and pooling. Unaudited. | [read: subagent] |
| `ahmethacibalgil/blood-tls-client` (MIT; 6 commits) | JSON and C ABI wrapper over Go `bogdanfinn/tls-client` v1.18.1 (utls). The fingerprints are upstream's. The live tests only assert that profiles differ; CI never turns them on. README: blocking cgo calls, Go GC, I/O escapes Blood's capability sandbox, tested only on macOS arm64. | [read: subagent] |
| `ferdiunal/vein` | OpenSSL through a C shim, UA `Vein/0.6.0`, no fingerprint code. | [read: subagent] |
| Hemoglobin, cyclops | Declare they do not hide. | [read: subagent] |

Gap noted by multiple sources and not tested by any Blood project: IP reputation, cookie and behaviour signals, CAPTCHA handling, and JS-level fingerprints (canvas, WebGL, fonts) from a non-Chrome engine. A matching TLS hello does not fix those. [read/blog]

## 10. Comparison table

Scale: Y = present and read in code or docs. P = partial. N = absent. ? = not checked. "Pool-ready surface" = a loopback API a supervisor could drive.

| Project | Kind | Age / activity | Stars | Licence | Blood pin | JS | CDP or driver | Isolation | Pool-ready surface | Anti-bot | Independent test? |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Blood Browser | engine | 3 d; 424 commits; 12 releases | 3,749 | MIT | 0.0.21 | own interp | CDP, WebDriver, MCP, HTTP | none (docs say no) | Y (HTTP queue, metrics, 429) | none by design | Y (MaTriXy, Sulat, az9713) |
| Blood Browser Stealth | fork | 1 d | 4 | MIT | 0.0.21 base | own | same | none | Y | Chrome 159 hello | FORK-assisted only |
| Hemoglobin | engine | 5 d; 5,204 commits | 109 | GPL-3.0 | 0.0.25 | own, no JIT | WebDriver, BiDi, MCP (no CDP) | sealed process, seccomp-style | P | none | N |
| Vixen | engine | 6 d | 5 | Apache-2.0 | 0.0.25 | borrowed (blood-web) | CDP subset, BiDi, MCP | multi-process `caps:[.Stdio]` | Y | ? | N |
| Cyclops | engine | 4 d | 4 | MIT | 0.0.24 | V8 (FFI) | CDP, MCP | Landlock, seccomp | Y | none | N |
| v8-blood | JS engine | 3 d | 29 | BSD-3 | 0.0.22 | V8 port, x64 only | n/a | n/a | n/a | n/a | N |
| Crimson, Carmine, Fireblood, GUI wrapper | misc | 1 to 4 d | 0 to 3 | MIT | mixed | partial | none or stdio | n/a | N | n/a | N |
| bview, Orlok, TurboTab | Chrome drivers | 2 to 4 d | 1 | MIT | various | Chrome | CDP client | Chrome's | P (Orlok socket) | Chrome | N |
| bloodwright CSW / THI / RKH | drivers | 3 d | 2 / 74 / 129 | MIT / Apache / Apache | 0.0.23 / 0.0.24 / 0.0.23 | Chrome or Blood Browser | CDP client | n/a | CSW lib; THI binary; RKH wrapper | n/a | RKH self-caveated |
| fcb (firecrawl-blood) | crawler | 5 d | 187 | AGPL-3.0 | 0.0.24 | none | n/a | n/a | CLI and serve | none | self-admitted parity |
| vein | fetcher | 2 d | 39 | Apache-2.0 | 0.0.22 | none | n/a | SSRF block | MCP, CLI | none | N |
| blood-seo-crawler, sitemap | crawlers | 2 d | 0 | MIT | 0.0.23 | none | n/a | n/a | CLI | n/a | N |
| bsoup | parser | 6 d | 3 | MIT | 0.0.25 | n/a | n/a | n/a | library | n/a | author-run |
| bloody-impersonate | TLS client | 1 d | 1 | MIT | 0.0.25 | n/a | n/a | n/a | library | browser-shaped hello, 28 profiles | N |
| blood-tls | TLS client | 5 d | 2 | MIT | 0.0.22 | n/a | n/a | n/a | library and cdylib | Chrome 158, Safari 26.3 | N |
| bloodpdf | HTML to PDF Wasm | 1 d | 2 | MIT | 0.0.23 | none | n/a | 0 imports | library | n/a | N |
| blood-pdf | HTML to PDF Wasm | 5 d; 766 commits | 13 | MIT | 0.0.23 | none | n/a | 0 imports, memory cap | library | n/a | N |
| blade | actor runtime | 6 d | 29 | Apache-2.0 | 0.0.22 | Bless JS | n/a | bwrap, seccomp, prlimit | Y | n/a | N |
| bleet | placement | 6 d | 2 | MIT | 0.0.22 | n/a | n/a | cgroup v2 | CLI | n/a | N |
| blood-workers | worker pool | 7 d | 0 | MIT | 0.0.19 | n/a | n/a | RLIMIT_DATA | library | n/a | N |
| Lightpanda | engine (Zig) | 3 y; v1.0.11 | 43,977 | AGPL-3.0 | n/a | V8 | CDP | none known | Y | none; 7 sannysoft failures | Y, mixed (ecomexperts) |
| Obscura | engine (Rust) | 8 mo | 45,728 | Apache-2.0 | n/a | V8 | CDP | WebGL helper uses bwrap | Y (`--workers`, max RSS) | opt-in stealth build | Y, one outside test |
| Camoufox | patched Firefox | 2.4 y | 15,270 | MPL-2.0 | n/a | SpiderMonkey | Playwright | n/a | n/a | strong claim; mixed outside | Y, mixed |
| Crawlee | crawler framework | 10 y | 26,864 | Apache-2.0 | n/a | via browsers | n/a | n/a | Y | fingerprint-suite, sessions | no independent block-rate data |

## 11. Overlap with the user's goal (facts, not a design)

The stated goal: a Blood-language pool for browser jobs and crawling that beats Crawlee and browser pools, with sandbox execution, speed and memory safety.

| Needed piece | Already exists in Blood world | Gap |
|---|---|---|
| Light browser engine for most pages | Blood Browser; Hemoglobin; Vixen; Cyclops (V8) | None passes a real-site conformance run; all days old; none has independent block-rate data. |
| Chrome fallback | bloodwright CSW and THI; bview; Orlok; cyclops/Orlok pipe use | CSW is single-thread per connection. |
| Job pool, deadline, kill | Blood Browser internal pool; `blood-workers`; `blade` keeper | Blood Browser pool has no job identity or retry; `blood-workers` is in-memory only. |
| Resource limits | `prlimit`, `bwrap`, `systemd-run --user`, cgroup writes through local ffi (blade, bleet, danube, compute) | macOS weak; each project has its own shim; none audited. |
| Seccomp filter in Blood | `blade/pkg/keeper/seccomp.blood` | Linux only; needs `bwrap` in `/usr/bin`. |
| Durable queue and leases | blade (SQLite + leases), blood-actor (Postgres `SKIP LOCKED`), bleet ledger | No queue with priorities, delay, flows; no multi-node story on `kv`. |
| Workflow replay and versioning | bloodgraph (route hash, `Incompatible`), Passage (effect keys, probes), blood-workers `deploy` (stateless only) | No project joins queue, browser and workflow. |
| Crawl frontier, robots, sitemap, scope | fcb (AGPL), blood-seo-crawler, vein parts | No politeness, no persistent frontier, no proxy or session rotation. |
| Anti-bot transport | bloody-impersonate, blood-tls, the stealth fork | All unaudited and single-author; no real-world block-rate test. |
| PDF without a browser | bloodpdf, blood-pdf (Wasm, zero imports) | No JS; fidelity numbers are author-run on author-chosen corpora. |
| Untrusted compute | bloodywasm (fuel plus memory cap, 13x slower than wasmtime), bloodkit (language-level) | Not a browser sandbox. |
| Deterministic fault simulation of a queue | None found in the ecosystem (Blood `std.sim` remains the only source, per report 03) | Unchanged. |

## 12. Where these findings contradict earlier reports in `docs/research/`

| # | Earlier statement | Where | Finding now | Tag |
|---|---|---|---|---|
| C1 | "Nothing in the Blood world has a durable queue, a workflow engine or a supervisor." | `00` finding 3 (and `03` lines 201-203) | True for `anomalyco/blood` itself. False for the ecosystem: `blade` (leases, SQLite, keeper), `bleet` (ledger, supervisor), `blood-workers` (supervisor, deploy lanes), `bloodgraph`, `Passage`, `blood-actor`, `danube`. All are days old. | [read] |
| C2 | "No sandbox exists anywhere in this space." | `00` finding 4 | Contradicted for Blood projects: `blade` (prlimit + bwrap + seccomp built in Blood), Hemoglobin (sealed process per document, seccomp or seatbelt), Cyclops (Landlock, seccomp), `blood-sandbox` (Firecracker, cgroup v2, jailer), danube and compute (systemd scope). Still true for Blood Browser, Crawlee and BullMQ. None has a security audit. | [read] |
| C3 | "No `rlimit` at spawn, no seccomp, no cgroup writes" (a gap in `std.sys`) | `00` section 3; `03` lines 27-30, 48 | The std gap stands. But working projects get all three from a wrapper (`prlimit`, `bwrap`, `systemd-run --user`) or a local ffi package: `blood-workers/pkg/worker_pool/pool.blood:166`, `blade/pkg/keeper/spawn.blood:114-116`, `bleet/src/groups.blood:19-67`. `03` line 58 already predicted the ffi path; it is now shown to work in several repos. `03` line 48 says issue #10134 is open; I did not re-check it. | [read] |
| C4 | "No `PDEATHSIG`" as a blocker for orphans | `00` section 3; `06` | Two working substitutes: worker exits on socket EOF (`blood-workers serve.blood:77-83`), and `bwrap --die-with-parent` (`blade`). Whether they hold under `kill -9` on macOS and Linux was not run. | [read] |
| C5 | "No extra fds (Chrome pipe mode needs fd 3 and 4)" | `00`; `03` line 26 | `blade/pkg/handover/handover.c` passes fds with SCM_RIGHTS from a local C package. `turbotab` drives Chrome over `--remote-debugging-pipe` from Blood (how it maps fd 3 and 4 was not read). | [read]/[inferred] |
| C6 | "Blood Browser ... cannot hide" (D2) and "A layer above cannot add fingerprint fidelity from outside the browser" | `00` table row D2; `01` line 356 | "Cannot" is wrong as stated. Upstream chooses not to. A fork patches the engine (section 2.5). Separate transports (`bloody-impersonate`, `blood-tls`) have browser-shaped hellos. What is true: the layer above the engine cannot add it. | [read] |
| C7 | `bloodpdf`: "No repository or package page was found by web search"; all numbers unchecked | `00` data point | Repo and release found (`ilyasakin/bloodpdf` v1.0.0). Wasm size 945.8 KiB and 9.25 ms (4-page report) match the post. "A few MiB of RAM" is not measured (native CLI row says 193.9 MiB). "99.89%" is mean SSIM over the author's own 23 to 28 cases; the CI gate is 0.88. A stronger, separate engine exists (`blood-pdf`). | [read] |
| C8 | "The public history I have is one shallow commit"; "private development repo; public history is squashed" | `01` lines 357, 378 | The public repo has 424 commits, PR-based, 30+ contributors. `BENCHMARKS.md` still says raw revisions like `3e483fa3` come from a non-public development repo, so some history may be private. The earlier statement came from a shallow clone. | [read] |
| C9 | "package version 0.1.1" | `01` line 3, 357, 378 | That is the version written in `docs/BENCHMARKS.md`. GitHub releases reach v0.1.12 on 12-28. The report's "API and flag churn is likely" is confirmed (12 releases in 3 days). | [read] |
| C10 | Blood Browser memory "34x less" and "29 MB" treated as headline in 01 section 5 | `01` lines 273-313 | `01` already marked them vendor and noted the Lightpanda demo. New: independent live-page numbers are 2.5x to 4.7x (MaTriXy 101.6 vs 261.2 MiB; Sulat 105 vs 277 MB). Vendor's own real-page run is 1.9 GB vs 2.8 GB. JS compute is 36x slower (Sulat). | [read]/[blog] |
| C11 | "WASM is no route to a browser pool" | `00` section 3 | Still true for running a browser in Wasm. But two zero-import Wasm HTML-to-PDF engines exist, and a Wasm interpreter with fuel limits (`bloodywasm`) exists. So Wasm is a route for the PDF and pure-compute job classes. | [read] |
| C12 | "Browser engines in Blood: Blood Browser only" (implicit in `00` section 1) | `00` table | At least Hemoglobin, Vixen/blood-web, Cyclops, Crimson, Carmine exist; Obscura's own README now benchmarks against Blood Browser. | [read] |
| C13 | Orphan Chromes: "One repo says pipe-launched Chrome outlives its parent on macOS" | `00` finding 5 | Not re-tested. No new evidence found in the repos read. | [unverified] |

Items in earlier reports I could not contradict and did not re-check: the `kv` single-writer rule, `bsqlite` slowness, trap-exits-process, 254 carrier threads, Blood Browser `NO_NEW_PRIVS`/`RLIMIT_DATA` only.

## 13. Risks that apply to almost every project above

1. Age: most repos are 1 to 6 days old; many have 0 to 5 stars and one author. [read]
2. Agent-written at speed: Hemoglobin about 1,300 commits per day; blood-pdf 766 commits in 4 days; v8-blood says Claude wrote it in a day and a half; Crimson has a "swarm playbook". Self-reported counts ("515/515", "18,367/18,367", "371/371") often come from self-authored harnesses. [read]
3. Blood pins differ (0.0.19 to 0.0.25) and Blood has no backward compatibility, so projects do not combine. [read]
4. Unaudited crypto and TLS in every pure-Blood network stack. [read]
5. Licence traps: AGPL (fcb, Lightpanda), GPL-3.0 (Hemoglobin, html2text-blood), PolyForm Noncommercial (MaTriXy benchmark scripts). [read]
6. Benchmarks on loopback, saved pages or in-memory input (fcb, blood-tls, Blood Browser crawl) say little about live sites. [read]
7. Each isolation recipe in section 7 needs Linux tools (`bwrap`, `prlimit`, `systemd-run --user`, cgroup v2 delegation). On macOS the limits are weak. [read]

## 14. Open questions this study did not settle

1. Does the stealth fork's JA4 and H2 shape equal a real Chrome 159 on the wire? (Needs a capture; not done.)
2. How do Blood Browser worker processes behave under 10,000 real, varied jobs? (Issues #449, #450, #506 suggest growth bugs.)
3. Which of the 197 open Blood Browser issues are crashes? (Titles read; bodies not.)
4. Does `bwrap --die-with-parent` or socket-EOF really leave zero orphans under `kill -9` on Linux and macOS?
5. How does `turbotab` pass fd 3 and 4 to Chrome from Blood?
6. What are the results in the openbrowser-ai scraping benchmark (PR #830)?
7. Are there Blood crawlers not found by topic or keyword search (the awesome lists were not read)?
8. Does Obscura's `obscura-benchmark` repo contain an honest Blood Browser arm? (Not read.)

## 15. Sources (web)

- Context.dev blog: https://www.context.dev/blog/introducing-blood-browser
- Vercel: https://vercel.com/i/what-is-blood-browser
- Sulat: https://news.sulat.com/2026/12/26/blood-browser/ and https://news.sulat.com/2026/12/28/blood-browser-stealth/
- tldr: https://tldr.tech/story/6b4ac876-4b29-4f17-bb00-2d24e74b401c
- Level1Techs: https://forum.level1techs.com/t/written-in-blood-blood-browser/262716
- MaTriXy: https://github.com/MaTriXy/browser-benchmarks
- az9713: https://github.com/az9713/blood-tutorial (`projects/09-browser-audit`)
- Lightpanda benchmark post: https://lightpanda.io/blog/posts/benchmarking-ai-native-headless-browsers
- Ujeebu: https://ujeebu.com/blog/new-headless-browsers-for-scraping-and-ai-agents
- ecomexperts: https://ecomexperts.au/blog/headless-browser-performance/
- Cloudflare Kitesurf: https://blog.cloudflare.com/kitesurf/
- Bot detection study: https://arxiv.org/html/2606.14525v1
- Obscura: https://github.com/h4ckf0r0day/obscura
- Hemoglobin: https://github.com/G-man3207/Hemoglobin
