// Build the combined summary for a run and compare every cell with the published verdicts.
//
// usage: node summarize.mjs <results-dir> [adapter,adapter,...]
//
// Reads  <results>/summary-<adapter>.tsv and <results>/summary-takeover-<adapter>.tsv (written by
// matrix.sh and takeover_matrix.sh from each cell's check.json), plus <results>/bootstrap.tsv.
// Writes <results>/summary.tsv, <results>/summary.md and <results>/compare.tsv.
// Exits non-zero when a cell is missing or errored, or an adapter could not be prepared. A verdict
// that differs from the published one is a finding, not a harness failure: it is reported and
// listed, and it does not change the exit code.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const benchRoot = resolve(here, '..');
const resultsDir = resolve(process.argv[2] || join(benchRoot, 'results'));
const baselinePath = join(benchRoot, 'baseline', 'published.tsv');

const CRASH_TAGS = ['clean', 'after_claim', 'mid_work', 'after_effect_before_ack', 'after_output_before_ack', 'lostack'];
const MODES = ['dedupe', 'no-dedupe'];
const TAKEOVER_WHENS = ['after', 'before'];

const readTsv = (path) => {
  if (!existsSync(path)) return { header: [], rows: [] };
  const lines = readFileSync(path, 'utf8').split('\n').filter((l) => l.trim());
  if (!lines.length) return { header: [], rows: [] };
  const header = lines[0].split('\t');
  const rows = lines.slice(1).map((line) => {
    const cells = line.split('\t');
    return Object.fromEntries(header.map((h, i) => [h, cells[i] ?? '']));
  });
  return { header, rows };
};

const version = (adapter) => {
  const file = join(benchRoot, 'adapters', adapter, 'VERSION');
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n')[0].trim() : 'unknown';
};

const bootstrap = Object.fromEntries(readTsv(join(resultsDir, 'bootstrap.tsv')).rows.map((r) => [r.adapter, r]));
const baseline = readTsv(baselinePath).rows;

const adapters = process.argv[3]
  ? process.argv[3].split(',').map((s) => s.trim()).filter(Boolean)
  : [...new Set([...baseline.map((r) => r.adapter), ...Object.keys(bootstrap)])];

const measured = new Map(); // adapter|phase|tag|mode -> row
const summaryRows = [];
for (const adapter of adapters) {
  for (const [phase, file] of [
    ['crash', join(resultsDir, `summary-${adapter}.tsv`)],
    ['takeover', join(resultsDir, `summary-takeover-${adapter}.tsv`)],
  ]) {
    for (const row of readTsv(file).rows) {
      measured.set(`${row.adapter}|${phase}|${row.tag}|${row.mode}`, { ...row, phase });
      summaryRows.push({
        adapter: row.adapter,
        phase,
        cell: row.cell,
        tag: row.tag,
        mode: row.mode,
        injection: phase === 'crash' ? row.tag : `hold-${row.when}`,
        status: phase === 'crash' ? '-' : row.status,
        takeover: phase === 'crash' ? '-' : row.takeover,
        verdict: row.verdict,
        jobs: row.jobs,
        completed: row.completed,
        held: row.held,
        dup_keys: row.dup_keys,
        accepted: row.accepted,
        queries: row.queries,
        violations: row.violations,
      });
    }
  }
}

const SUMMARY_COLUMNS = [
  'adapter', 'phase', 'cell', 'tag', 'mode', 'injection', 'status', 'takeover', 'verdict',
  'jobs', 'completed', 'held', 'dup_keys', 'accepted', 'queries', 'violations',
];
const toLine = (row, columns) => columns.map((c) => row[c] ?? '-').join('\t');
writeFileSync(
  join(resultsDir, 'summary.tsv'),
  [SUMMARY_COLUMNS.join('\t'), ...summaryRows.map((r) => toLine(r, SUMMARY_COLUMNS))].join('\n') + '\n',
);

const published = new Map(baseline.map((r) => [`${r.adapter}|${r.phase}|${r.tag}|${r.mode}`, r]));

const expected = [];
for (const adapter of adapters) {
  for (const mode of MODES) for (const tag of CRASH_TAGS) expected.push({ adapter, phase: 'crash', tag, mode });
  for (const when of TAKEOVER_WHENS) for (const mode of MODES) expected.push({ adapter, phase: 'takeover', tag: `takeover-${when}`, mode });
}

const compareRows = [];
const problems = [];
const differences = [];
for (const cell of expected) {
  const key = `${cell.adapter}|${cell.phase}|${cell.tag}|${cell.mode}`;
  const row = measured.get(key);
  const base = published.get(key);
  const publishedStatus = base?.status ?? 'absent';
  const publishedVerdict = base?.verdict ?? '-';
  let measuredStatus = row ? (cell.phase === 'crash' ? '-' : row.status) : 'missing';
  let measuredVerdict = row ? row.verdict : '-';
  let same = 'no';
  let note = '';

  if (!row) {
    const b = bootstrap[cell.adapter];
    if (b && b.status === 'slot-empty') {
      measuredStatus = 'slot-empty';
      same = 'n/a';
      note = b.detail || 'documented slot, no adapter yet';
    } else if (b && b.status !== 'ready') {
      measuredStatus = 'unsupported';
      note = b.detail || 'adapter unavailable';
      problems.push(`${cell.adapter} ${cell.phase} ${cell.tag} ${cell.mode}: unsupported (${note})`);
    } else {
      problems.push(`${cell.adapter} ${cell.phase} ${cell.tag} ${cell.mode}: no row in the summary`);
    }
  } else if (measuredVerdict === 'ERROR') {
    problems.push(`${cell.adapter} ${cell.phase} ${cell.tag} ${cell.mode}: ${row.violations || 'cell errored'}`);
  } else if (publishedStatus === 'absent') {
    same = 'n/a';
    note = 'no published baseline for this cell';
  } else if (cell.phase === 'crash') {
    same = publishedVerdict === measuredVerdict ? 'yes' : 'no';
    if (same === 'no') {
      note = `violations: ${row.violations}`;
      differences.push({ ...cell, publishedVerdict, measuredVerdict, violations: row.violations, cellName: row.cell });
    }
  } else {
    same = publishedStatus === measuredStatus && publishedVerdict === measuredVerdict ? 'yes' : 'no';
    if (same === 'no') {
      note = `violations: ${row.violations}`;
      differences.push({
        ...cell, publishedVerdict, measuredVerdict, publishedStatus, measuredStatus,
        violations: row.violations, cellName: row.cell,
      });
    }
  }

  compareRows.push({
    adapter: cell.adapter,
    phase: cell.phase,
    tag: cell.tag,
    mode: cell.mode,
    published_status: publishedStatus,
    published_verdict: publishedVerdict,
    measured_status: measuredStatus,
    measured_verdict: measuredVerdict,
    same,
    note,
  });
}

const COMPARE_COLUMNS = [
  'adapter', 'phase', 'tag', 'mode', 'published_status', 'published_verdict',
  'measured_status', 'measured_verdict', 'same', 'note',
];
writeFileSync(
  join(resultsDir, 'compare.tsv'),
  [COMPARE_COLUMNS.join('\t'), ...compareRows.map((r) => toLine(r, COMPARE_COLUMNS))].join('\n') + '\n',
);

const passCount = (adapter, mode) =>
  CRASH_TAGS.filter((tag) => measured.get(`${adapter}|crash|${tag}|${mode}`)?.verdict === 'PASS').length;
const publishedPassCount = (adapter, mode) =>
  CRASH_TAGS.filter((tag) => published.get(`${adapter}|crash|${tag}|${mode}`)?.verdict === 'PASS').length;
const takeoverCell = (adapter, when, mode) => measured.get(`${adapter}|takeover|takeover-${when}|${mode}`);
const takeoverText = (row) => (row ? `${row.status === 'ok' ? '' : `${row.status}: `}${row.verdict}` : 'missing');

const md = [];
md.push('# Correctness benchmark summary', '');
md.push(`- results: \`${resultsDir}\``);
md.push(`- adapters: ${adapters.join(', ')}`);
md.push(`- cells expected: ${expected.length}, measured: ${summaryRows.length}`);
md.push(`- cells whose verdict differs from the published one: ${differences.length}`);
md.push(`- cells missing, errored or unsupported: ${problems.length}`, '');

md.push('## Crash and lost-acknowledgement matrix (6 cells per mode)', '');
md.push('| adapter | version | dedupe | no-dedupe | published dedupe | published no-dedupe | match |');
md.push('| --- | --- | --- | --- | --- | --- | --- |');
for (const adapter of adapters) {
  const bstatus = bootstrap[adapter]?.status ?? 'unknown';
  const ready = bstatus === 'ready';
  const countText = (mode) =>
    ready ? `${passCount(adapter, mode)}/6` : bstatus === 'slot-empty' ? 'slot empty' : 'unsupported';
  const match = ready && CRASH_TAGS.every((tag) =>
    MODES.every((mode) => {
      const row = measured.get(`${adapter}|crash|${tag}|${mode}`);
      const base = published.get(`${adapter}|crash|${tag}|${mode}`);
      if (!row) return false;
      if (!base || base.status === 'absent') return true;
      return base.verdict === row.verdict;
    }),
  );
  md.push(
    `| \`${adapter}\` | ${version(adapter)} | ${countText('dedupe')} | ${countText('no-dedupe')} | ` +
      `${publishedPassCount(adapter, 'dedupe')}/6 | ${publishedPassCount(adapter, 'no-dedupe')}/6 | ` +
      `${!ready ? '-' : match ? 'yes' : 'NO'} |`,
  );
}
md.push('');

md.push('## Split-brain takeover cells', '');
md.push('| adapter | hold after, no-dedupe | hold after, dedupe | hold before, no-dedupe | hold before, dedupe |');
md.push('| --- | --- | --- | --- | --- |');
for (const adapter of adapters) {
  const bstatus = bootstrap[adapter]?.status ?? 'unknown';
  if (bstatus !== 'ready') {
    const text = bstatus === 'slot-empty' ? 'slot empty' : 'unsupported';
    md.push(`| \`${adapter}\` | ${text} | ${text} | ${text} | ${text} |`);
    continue;
  }
  md.push(
    `| \`${adapter}\` | ${takeoverText(takeoverCell(adapter, 'after', 'no-dedupe'))} | ` +
      `${takeoverText(takeoverCell(adapter, 'after', 'dedupe'))} | ` +
      `${takeoverText(takeoverCell(adapter, 'before', 'no-dedupe'))} | ` +
      `${takeoverText(takeoverCell(adapter, 'before', 'dedupe'))} |`,
  );
}
md.push('');

md.push('## Cells whose verdict differs from the published one', '');
if (!differences.length) {
  md.push('None. Every cell with a published verdict reproduced it.', '');
} else {
  md.push('| adapter | phase | tag | mode | published | measured | violations | raw output |');
  md.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const d of differences) {
    const publishedText = d.publishedStatus && d.publishedStatus !== '-' ? `${d.publishedStatus}: ` : '';
    const measuredText = d.measuredStatus && d.measuredStatus !== '-' ? `${d.measuredStatus}: ` : '';
    md.push(
      `| \`${d.adapter}\` | ${d.phase} | ${d.tag} | ${d.mode} | ${publishedText}${d.publishedVerdict} | ` +
        `${measuredText}${d.measuredVerdict} | ${d.violations} | \`${d.cellName}/check.json\`, \`${d.cellName}.out\` |`,
    );
  }
  md.push('');
}

if (problems.length) {
  md.push('## Cells missing, errored or unsupported', '');
  for (const p of problems) md.push(`- ${p}`);
  md.push('');
}

writeFileSync(join(resultsDir, 'summary.md'), md.join('\n') + '\n');

console.log(md.join('\n'));
console.log(`summary: ${join(resultsDir, 'summary.tsv')}`);
console.log(`compare: ${join(resultsDir, 'compare.tsv')}`);
console.log(`markdown: ${join(resultsDir, 'summary.md')}`);
process.exit(problems.length ? 1 : 0);
