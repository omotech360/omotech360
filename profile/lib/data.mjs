// Loads fetched GitHub data, or deterministic sample data when nothing was fetched.
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const iso = d => d.toISOString().slice(0, 10);

function sampleData() {
  const rand = rng(2024);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const start = new Date(today); start.setUTCDate(start.getUTCDate() - 364);
  start.setUTCDate(start.getUTCDate() - start.getUTCDay()); // GitHub's calendar starts on a Sunday
  const calendar = [];
  let streak = 0;
  for (let d = new Date(start); d <= today; d.setUTCDate(d.getUTCDate() + 1)) {
    const weekend = d.getUTCDay() % 6 === 0;
    if (streak > 0) streak--; else if (rand() < 0.03) streak = 8 + Math.floor(rand() * 20);
    const active = streak > 0 || rand() < (weekend ? 0.25 : 0.6);
    calendar.push({ date: iso(d), count: active ? 1 + Math.floor(rand() ** 2 * 14) : 0 });
  }
  return {
    sample: true,
    stats: { commits: 412, pullRequests: 38, issues: 9, stars: 3, repos: 1 },
    totalContributions: calendar.reduce((s, d) => s + d.count, 0),
    calendar,
    languages: {
      PHP: { size: 410000 }, JavaScript: { size: 260000 }, TypeScript: { size: 190000 },
      CSS: { size: 70000 }, HTML: { size: 45000 }, Python: { size: 20000 },
    },
  };
}

export async function loadData(profileDir) {
  const file = join(profileDir, 'data', 'github.json');
  if (existsSync(file)) {
    const d = JSON.parse(await readFile(file, 'utf8'));
    return { sample: false, ...d };
  }
  console.log('render: no profile/data/github.json, using sample data.');
  return sampleData();
}

/** current and longest streak from a sorted calendar */
export function streaks(calendar) {
  let longest = { len: 0, start: null, end: null }, run = 0, runStart = null;
  calendar.forEach((d, i) => {
    if (d.count > 0) {
      if (run === 0) runStart = i;
      run++;
      if (run > longest.len) longest = { len: run, start: runStart, end: i };
    } else run = 0;
  });
  let end = calendar.length - 1;
  if (end >= 0 && calendar[end].count === 0) end--; // today not counted yet
  let i = end;
  while (i >= 0 && calendar[i].count > 0) i--;
  const current = { len: end - i, start: end - i > 0 ? i + 1 : null, end: end - i > 0 ? end : null };
  return { current, longest };
}

/** language shares rounded to whole percent (largest remainder), top 5 + Other */
export function languageShares(languages) {
  const list = Object.entries(languages).map(([name, v]) => ({ name, size: v.size })).sort((a, b) => b.size - a.size);
  const top = list.slice(0, 5);
  const rest = list.slice(5).reduce((s, l) => s + l.size, 0);
  if (rest > 0) top.push({ name: 'Other', size: rest });
  const total = top.reduce((s, l) => s + l.size, 0) || 1;
  const raw = top.map(l => ({ ...l, exact: (l.size / total) * 100 }));
  raw.forEach(l => (l.pct = Math.floor(l.exact)));
  let left = 100 - raw.reduce((s, l) => s + l.pct, 0);
  [...raw].sort((a, b) => (b.exact - b.pct) - (a.exact - a.pct)).forEach(l => { if (left > 0) { l.pct++; left--; } });
  return raw.filter(l => l.pct > 0);
}
