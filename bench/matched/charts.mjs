// Run from anywhere with Node 22+. Generate the two GitHub-safe README images.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path => new URL(path, import.meta.url);
const { result } = JSON.parse(execFileSync(process.execPath, [fileURLToPath(here('check.mjs'))]));
const ink = '#edf4fa', muted = '#adbed0', mint = '#54e3bb', red = '#ff987e';
const rect = (x, y, w, h, color, r = 4) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"/>`;
const text = (x, y, label, fill = ink, size = 17, weight = 500, anchor = 'start') =>
  `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${label}</text>`;
function save(name, title, height, content) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="${height}" viewBox="0 0 760 ${height}" role="img" aria-labelledby="title">
<title id="title">${title}</title>
${rect(0, 0, 760, height, '#101923', 14)}
<g font-family="Arial, Helvetica, sans-serif" style="font-variant-numeric:tabular-nums">
${content.join('\n')}
</g>
</svg>\n`;
  writeFileSync(here('../../assets/' + name + '.svg'), svg);
}

const labels = { 'bp-stock': 'BP default', bp: 'BP prepared', 'bp-batch': 'BP batch', bullmq: 'BullMQ', pgboss: 'pg-boss' };
const small = result.filter(r => r.task === 'queue' && r.concurrency === 8)
  .sort((a, b) => b.jobsPerSecond - a.jobsPerSecond);
const speed = [
  text(24, 36, 'Small jobs', ink, 21, 700),
  text(736, 35, '8 at once   /   5 runs per setup', muted, 16, 500, 'end'),
  text(24, 76, 'Queue', muted, 16),
  text(467, 76, 'Jobs/sec ↑', muted, 16, 500, 'end'),
  text(604, 76, 'CPU ms/job ↓', muted, 16, 500, 'end'),
  text(736, 76, 'RAM MiB ↓', muted, 16, 500, 'end'),
  rect(24, 89, 712, 1, '#344352'),
];
small.forEach((r, i) => {
  const y = 120 + i * 38;
  const color = r.kind === 'bp-batch' ? mint : r.kind.startsWith('bp') ? '#2eae94' : '#90a6be';
  const value = (x, k, digits) => {
    const best = k === 'jobsPerSecond' ? i === 0 : r[k] === Math.min(...small.map(row => row[k]));
    return text(x, y, r[k].toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits}),
      best ? mint : ink, 18, best ? 700 : 500, 'end');
  };
  speed.push(text(24, y, labels[r.kind], ink, 17, i ? 500 : 700),
    rect(155, y - 14, 239, 15, '#233241'),
    rect(155, y - 14, Math.round(239 * r.jobsPerSecond / small[0].jobsPerSecond), 15, color),
    value(467, 'jobsPerSecond', 0), value(604, 'cpuMsPerJob', 2), value(736, 'peakRssMiB', 1));
});
save('speed', 'Small job medians at concurrency eight. Higher throughput and lower CPU and RAM are better.', 298, speed);

function read(path) {
  const [header, ...rows] = readFileSync(here(path), 'utf8').trim().split('\n');
  const keys = header.split('\t');
  return rows.map(line => Object.fromEntries(line.split('\t').map((v, i) => [keys[i], v])));
}
const cases = read('summary.tsv');
const all = [...cases, ...read('../results/summary.tsv')];
const names = { bp: 'Blood Pool', bloodjobs: 'blood-jobs', pgboss_intent: 'pg-boss + intent', fsq: 'File queue',
  dbos: 'DBOS', bullmq: 'BullMQ', pgboss: 'pg-boss', river: 'River', naive: 'Naive control' };
const matrix = [
  text(24, 36, 'Recovery tests', ink, 21, 700),
  rect(565, 21, 18, 16, mint), text(591, 35, 'Pass', ink, 16),
  failure(658, 21, 18), text(684, 35, 'Fail', ink, 16),
  text(24, 77, 'Setup', muted, 16),
  text(299, 77, 'Receiver blocks repeats', muted, 16, 500, 'middle'),
  text(542, 77, 'Receiver allows repeats', muted, 16, 500, 'middle'),
  text(736, 77, 'Passed', muted, 16, 500, 'end'),
  rect(24, 90, 712, 1, '#344352'),
];
function failure(x, y, w) {
  return rect(x, y, w, 16, '#582f30') +
    `<path d="M${x + w/2 - 4} ${y + 4}l8 8m0 -8l-8 8" stroke="${red}" stroke-width="2"/>`;
}
const scenarios = cases.filter(r => r.mode === 'dedupe').map(r => r.tag);
assert.equal(new Set(scenarios).size, 8);
Object.entries(names).forEach(([id, label], i) => {
  const y = 119 + 32 * i;
  let passed = 0;
  matrix.push(text(24, y, label, ink, 17, i ? 500 : 700));
  ['dedupe', 'no-dedupe'].forEach((mode, group) => scenarios.forEach((tag, j) => {
    const rows = all.filter(r => r.adapter === id && r.mode === mode && r.tag === tag);
    assert.equal(rows.length, 1);
    const [r] = rows;
    assert(r.status !== 'invalid' && (r.phase !== 'takeover' || r.takeover === 'yes'));
    assert(['PASS', 'FAIL'].includes(r.verdict));
    const x = 189 + 243 * group + 28 * j;
    if (r.verdict === 'PASS') {
      matrix.push(rect(x, y - 14, 24, 16, i ? '#268975' : mint));
      passed++;
    } else matrix.push(failure(x, y - 14, 24));
  }));
  matrix.push(text(736, y, passed + '/16', passed === 16 ? mint : ink, 17, 600, 'end'));
});
save('recovery', 'Recovery by setup. Each square represents 60 jobs. Only Blood Pool passed all 16 tests.', 402, matrix);

// The embedded schedule uses a different batch size and measures total cgroup memory.
const storage = JSON.parse(execFileSync(process.execPath, [fileURLToPath(here('../embedded/check.mjs'))]));
const bars = [
  text(24, 36, 'Small jobs per second', ink, 21, 700),
  rect(445, 21, 18, 16, '#90a6be'), text(471, 35, 'Individual', ink, 16),
  rect(580, 21, 18, 16, '#ff667e'), text(606, 35, 'Batches of 8', ink, 16),
  rect(24, 57, 712, 1, '#344352'),
];
const engines = { postgres: 'PostgreSQL', memory: 'PGlite memory', disk: 'PGlite disk' };
const rates = storage.result.filter(r => r.task === 'queue');
const fastest = Math.max(...rates.map(r => r.jobsPerSecond));
Object.entries(engines).forEach(([backend, label], i) => {
  const y = 78 + i * 72;
  bars.push(text(24, y + 26, label, ink, 17, 600));
  ['bp-stock', 'bp-batch'].forEach((kind, k) => {
    const { jobsPerSecond } = rates.find(r => r.backend === backend && r.kind === kind);
    bars.push(rect(185, y + 24 * k, 462, 17, '#233241'),
      rect(185, y + 24 * k, Math.round(462 * jobsPerSecond / fastest), 17, k ? '#ff667e' : '#90a6be'),
      text(736, y + 15 + 24 * k, Math.round(jobsPerSecond).toLocaleString('en-US'), ink, 18, 600, 'end'));
  });
});
save('storage', 'Small jobs per second at concurrency eight. Median of three runs.', 288, bars);
