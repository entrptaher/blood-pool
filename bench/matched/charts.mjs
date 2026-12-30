// Run from anywhere with Node 22+. Generate self-contained SVGs from the verified benchmark runs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path => new URL(path, import.meta.url);
const { result } = JSON.parse(execFileSync(process.execPath, [fileURLToPath(here('check.mjs'))]));
const ink = '#fff8fa', muted = '#c6bbc3', accent = '#ff647c', amber = '#ffbe75';
const track = '#322832', neutral = '#aba2b2', rule = '#463742';
const ruby = 'url(#ruby)';
const rect = (x, y, w, h, color, r = 4) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"/>`;
const text = (x, y, label, fill = ink, size = 17, weight = 500, anchor = 'start') =>
  `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${label}</text>`;
function save(name, title, height, content) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="${height}" viewBox="0 0 760 ${height}" role="img" aria-labelledby="title">
<title id="title">${title}</title>
<defs>
  <linearGradient id="panel" x2=".96" y2=".4">
    <stop stop-color="#270f19"/><stop offset=".7" stop-color="#141116"/>
  </linearGradient>
  <linearGradient id="ruby">
    <stop stop-color="#ce0932"/><stop offset="1" stop-color="#ff5067"/>
  </linearGradient>
  <linearGradient id="glint">
    <stop stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".45"/>
    <stop offset="1" stop-color="#fff" stop-opacity="0"/>
  </linearGradient>
  <style>
    .glint {opacity:0}
    @media (prefers-reduced-motion: no-preference) {
      .glint {animation:sweep 7s ease-in-out infinite}
    }
    @keyframes sweep {
      0% {transform:translateX(0);opacity:0}
      8%,42% {opacity:1}
      53%,100% {transform:translateX(630px);opacity:0}
    }
  </style>
</defs>
${rect(0, 0, 760, height, 'url(#panel)', 16)}
<g font-family="Arial, Helvetica, sans-serif" style="font-variant-numeric:tabular-nums">
${content.join('\n')}
</g>
</svg>\n`;
  writeFileSync(here('../../assets/' + name + '.svg'), svg);
}

// Sweep over the highlighted data without ever changing the measured bar lengths.
function highlight(shapes, height) {
  return `<clipPath id="highlights">${shapes.join('')}</clipPath>
<g clip-path="url(#highlights)"><rect class="glint" x="58" width="88" height="${height}" fill="url(#glint)"/></g>`;
}

const labels = { 'bp-stock': 'BP default', bp: 'BP prepared', 'bp-batch': 'BP batch', bullmq: 'BullMQ', pgboss: 'pg-boss' };
const small = result.filter(r => r.task === 'queue' && r.concurrency === 8)
  .sort((a, b) => b.jobsPerSecond - a.jobsPerSecond);
const speed = [
  text(24, 36, 'Small job performance', ink, 21, 700),
  text(736, 35, '8 at once   /   5 runs per setup', muted, 16, 500, 'end'),
  text(24, 76, 'Queue', muted, 16),
  text(467, 76, 'Jobs/sec ↑', muted, 16, 500, 'end'),
  text(604, 76, 'CPU ms/job ↓', muted, 16, 500, 'end'),
  text(736, 76, 'RAM MiB ↓', muted, 16, 500, 'end'),
  rect(24, 89, 712, 1, rule),
];
small.forEach((r, i) => {
  const y = 120 + i * 38;
  const color = r.kind === 'bp-batch' ? ruby : r.kind.startsWith('bp') ? '#d34b64' : neutral;
  const value = (x, k, digits) => {
    const best = k === 'jobsPerSecond' ? i === 0 : r[k] === Math.min(...small.map(row => row[k]));
    return text(x, y, r[k].toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits}),
      best ? accent : ink, 18, best ? 700 : 500, 'end');
  };
  speed.push(text(24, y, labels[r.kind], ink, 17, i ? 500 : 700),
    rect(155, y - 14, 239, 15, track),
    rect(155, y - 14, Math.round(239 * r.jobsPerSecond / small[0].jobsPerSecond), 15, color),
    value(467, 'jobsPerSecond', 0), value(604, 'cpuMsPerJob', 2), value(736, 'peakRssMiB', 1));
});
speed.push(highlight([rect(155, 106, 239, 15, ink)], 298));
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
const highlights = [];
const matrix = [
  text(24, 36, 'Recovery tests', ink, 21, 700),
  rect(565, 21, 18, 16, neutral), text(591, 35, 'Pass', ink, 16),
  failure(658, 21, 18), text(684, 35, 'Fail', ink, 16),
  text(24, 77, 'Setup', muted, 16),
  text(299, 77, 'Receiver blocks repeats', muted, 16, 500, 'middle'),
  text(542, 77, 'Receiver allows repeats', muted, 16, 500, 'middle'),
  text(736, 77, 'Passed', muted, 16, 500, 'end'),
  rect(24, 90, 712, 1, rule),
];
function failure(x, y, w) {
  return rect(x, y, w, 16, '#473024') +
    `<path d="M${x + w/2 - 4} ${y + 4}l8 8m0 -8l-8 8" stroke="${amber}" stroke-width="2"/>`;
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
      const tile = rect(x, y - 14, 24, 16, i ? '#8c8292' : '#f63054');
      matrix.push(tile);
      if (!i) highlights.push(tile);
      passed++;
    } else matrix.push(failure(x, y - 14, 24));
  }));
  matrix.push(text(736, y, passed + '/16', passed === 16 ? accent : ink, 17, 600, 'end'));
});
matrix.push(highlight(highlights, 402));
save('recovery', 'Recovery by setup. Each square represents 60 jobs. Only Blood Pool passed all 16 tests.', 402, matrix);

// The embedded schedule uses a different batch size and measures total cgroup memory.
const storage = JSON.parse(execFileSync(process.execPath, [fileURLToPath(here('../embedded/check.mjs'))]));
const batchBars = [];
const bars = [
  text(24, 36, 'Small jobs per second', ink, 21, 700),
  rect(445, 21, 18, 16, neutral), text(471, 35, 'Individual', ink, 16),
  rect(580, 21, 18, 16, ruby), text(606, 35, 'Batches of 8', ink, 16),
  rect(24, 57, 712, 1, rule),
];
const engines = { postgres: 'PostgreSQL', memory: 'PGlite memory', disk: 'PGlite disk' };
const rates = storage.result.filter(r => r.task === 'queue');
const fastest = Math.max(...rates.map(r => r.jobsPerSecond));
Object.entries(engines).forEach(([backend, label], i) => {
  const y = 78 + i * 72;
  bars.push(text(24, y + 26, label, ink, 17, 600));
  ['bp-stock', 'bp-batch'].forEach((kind, k) => {
    const { jobsPerSecond } = rates.find(r => r.backend === backend && r.kind === kind);
    const bar = rect(185, y + 24 * k, Math.round(462 * jobsPerSecond / fastest), 17, k ? ruby : neutral);
    if (k) batchBars.push(bar);
    bars.push(rect(185, y + 24 * k, 462, 17, track), bar,
      text(736, y + 15 + 24 * k, Math.round(jobsPerSecond).toLocaleString('en-US'), ink, 18, 600, 'end'));
  });
});
bars.push(highlight(batchBars, 288));
save('storage', 'Small jobs per second at concurrency eight. Median of three runs.', 288, bars);
