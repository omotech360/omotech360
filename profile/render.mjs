// Draws every profile card in light and dark into profile/cards/, then writes README.md.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { THEMES, card, finish, esc, wrap, truncate, textWidth, icon } from './lib/svg.mjs';
import { pixelWord } from './lib/pixelfont.mjs';
import { loadData, streaks, languageShares } from './lib/data.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const config = JSON.parse(await readFile(join(here, 'config.json'), 'utf8'));
const data = await loadData(here);
const P = config.loopSeconds ?? 12;
const FULL = 1280, HALF = 630;

const seeded = seed => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); };
const fmtNum = n => n.toLocaleString('en-US');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (iso, year = false) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}${year ? `, ${y}` : ''}`; };
const fmtRange = (a, b) => (a === b ? fmtDate(a, true) : `${fmtDate(a, a.slice(0, 4) !== b.slice(0, 4))} – ${fmtDate(b, true)}`);

// ---------------------------------------------------------------- portrait
// Returns a 40x40 array of luminance 0..1 for face pixels, null for background.
async function portrait() {
  const N = 40;
  const src = [join(root, config.photo?.file ?? 'profile/photo.jpg'), join(here, 'data', 'avatar.png')].find(existsSync);
  if (!src) {
    console.log('render: no photo found, drawing a placeholder silhouette.');
    const grid = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const head = ((x - 20) / 9.5) ** 2 + ((y - 15) / 11.5) ** 2 <= 1;
      const body = ((x - 20) / 17) ** 2 + ((y - 41) / 13) ** 2 <= 1;
      const neck = Math.abs(x - 20) <= 4 && y >= 24 && y <= 30;
      grid.push(head || body || neck ? 0.25 + 0.6 * (x / N) * (head ? 1 : 0.7) : null);
    }
    return grid;
  }
  const img = sharp(src).rotate();
  const meta = await img.metadata();
  const { x = 0.5, y = 0.5, size = 1 } = config.photo?.crop ?? {};
  const side = Math.round(Math.min(meta.width, meta.height) * Math.min(1, size));
  const left = Math.max(0, Math.min(meta.width - side, Math.round(x * meta.width - side / 2)));
  const top = Math.max(0, Math.min(meta.height - side, Math.round(y * meta.height - side / 2)));
  const { data: px } = await sharp(src).rotate().extract({ left, top, width: side, height: side })
    .resize(N, N, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });

  const rgb = i => [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]];
  // Background colour = average of the border pixels; flood fill similar pixels from the edges.
  const border = [];
  for (let i = 0; i < N; i++) border.push(i, (N - 1) * N + i, i * N, i * N + N - 1);
  // Most common border colour (shoulders often touch the bottom edge, so an average would be off).
  const dist = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
  const bg = rgb(border.reduce((best, i) => {
    const score = border.filter(j => dist(rgb(i), rgb(j)) < 30).length;
    return score > best.score ? { i, score } : best;
  }, { i: border[0], score: -1 }).i);
  const near = i => Math.hypot(...rgb(i).map((v, k) => v - bg[k])) < 48;
  const isBg = new Uint8Array(N * N), stack = border.filter(near);
  stack.forEach(i => (isBg[i] = 1));
  while (stack.length) {
    const i = stack.pop(), cx = i % N, cy = (i / N) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy, j = ny * N + nx;
      if (nx >= 0 && ny >= 0 && nx < N && ny < N && !isBg[j] && near(j)) { isBg[j] = 1; stack.push(j); }
    }
  }
  // If almost everything looks like background, the photo has no plain backdrop: keep every pixel.
  const bgShare = isBg.reduce((s, v) => s + v, 0) / (N * N);
  const lum = Array.from({ length: N * N }, (_, i) => { const [r, g, b] = rgb(i); return 0.2126 * r + 0.7152 * g + 0.0722 * b; });
  const face = lum.filter((_, i) => bgShare > 0.85 || !isBg[i]);
  const sorted = [...face].sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.02)] ?? 0, hi = sorted[Math.floor(sorted.length * 0.98)] ?? 255;
  return lum.map((l, i) => (bgShare <= 0.85 && isBg[i] ? null : Math.max(0, Math.min(1, (l - lo) / (hi - lo || 1)))));
}

// ---------------------------------------------------------------- cards
function headerCard(t, face) {
  const c = card(FULL, 420, t, { title: `${config.headerName}: ${config.role}, ${config.location}`, period: P });
  // Portrait: 40x40 rounded squares. Light mode: dark pixels -> strong shades. Dark mode: flipped.
  const N = 40, pitch = 9, sz = 7.4, ox = 38, oy = 30;
  const cells = [];
  face.forEach((v, i) => {
    const x = ox + (i % N) * pitch, y = oy + ((i / N) | 0) * pitch;
    if (v === null) { cells.push(`<rect x="${x}" y="${y}" width="${sz}" height="${sz}" rx="1.6" fill="${t.empty}"/>`); return; }
    const l = t.name === 'light' ? 1 - v : v;
    const shade = t.shades[Math.min(6, Math.floor(l * 7))];
    const dist = Math.hypot((i % N) - 20, ((i / N) | 0) - 20) / 28;
    cells.push(`<rect x="${x}" y="${y}" width="${sz}" height="${sz}" rx="1.6" fill="${t.empty}"/>` +
      `<rect class="${c.a('pop', 0.1 + dist * 1.4)}" x="${x}" y="${y}" width="${sz}" height="${sz}" rx="1.6" fill="${shade}"/>`);
  });
  c.add(`<g>${cells.join('')}</g>`);

  // Name in 5x7 pixels on a contribution-graph grid.
  const word = pixelWord(config.headerName.slice(0, 8));
  const cols = word.cols + 4, rows = 9, gx = 460, maxW = 780;
  const cell = Math.min(24, Math.floor(maxW / cols)), csz = cell - 4;
  const gy = 62, rand = seeded(7);
  c.prompt(gx, 40, `whoami  # @${config.username}`, 16);
  const nameCells = [], grid = [];
  for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
    const x = gx + q * cell, y = gy + r * cell;
    grid.push(`<rect x="${x}" y="${y}" width="${csz}" height="${csz}" rx="3" fill="${t.empty}"/>`);
    const lvl = rand();
    if (lvl > 0.35) grid.push(`<rect class="${c.a('noise', rand() * 0.25)}" opacity="0" x="${x}" y="${y}" width="${csz}" height="${csz}" rx="3" fill="${t.levels[1 + Math.floor(rand() * 4)]}"/>`);
    if (word.lit.has(`${q - 2},${r - 1}`)) {
      grid.push(`<rect class="${c.a('pop', 1.5 + q * 0.045)}" x="${x}" y="${y}" width="${csz}" height="${csz}" rx="3" fill="${t.levels[t.name === 'light' ? 3 : 4]}"/>`);
      nameCells.push(`<rect x="${x}" y="${y}" width="${csz}" height="${csz}" rx="3" fill="#fff"/>`);
    }
  }
  c.add(`<g>${grid.join('')}</g>`);
  // Soft light sweeping across the lit squares.
  const gw = cols * cell;
  c.defs.push(`<mask id="nm">${nameCells.join('')}</mask>`,
    `<linearGradient id="sw" x1="0" x2="1"><stop offset="0" stop-color="${t.glow}" stop-opacity="0"/><stop offset=".5" stop-color="${t.glow}" stop-opacity=".55"/><stop offset="1" stop-color="${t.glow}" stop-opacity="0"/></linearGradient>`);
  c.css.push(`@keyframes sweep{0%,24%{transform:translateX(0)}40%,100%{transform:translateX(${gw + 400}px)}}`);
  c.add(`<g mask="url(#nm)"><rect class="sweep" x="${gx - 260}" y="${gy}" width="220" height="${rows * cell}" fill="url(#sw)"/></g>`);

  const ty = gy + rows * cell + 40;
  const roleLines = wrap(config.role, Math.floor(maxW / (20 * 0.6)), 2);
  roleLines.forEach((l, i) => c.text(gx, ty + i * 30, l, { size: 20, weight: 700, cls: c.a('fade', 2.2 + i * 0.15) }));
  const ly = ty + roleLines.length * 30 + 6;
  c.add(`<rect class="${c.a('pop', 2.6)}" x="${gx}" y="${ly - 13}" width="13" height="13" rx="2" fill="${t.levels[3]}"/>`);
  c.text(gx + 24, ly, config.location, { size: 17, fill: t.muted, cls: c.a('fade', 2.6) });
  return c;
}

function aboutCard(t) {
  const items = config.about.slice(0, 6);
  const top = 46, gap = 54, h = top + 40 + items.length * gap;
  const c = card(FULL, h, t, { title: `About ${config.headerName}: ` + items.map(i => `${i.message} (${i.date})`).join('; '), period: P });
  // terminal title bar
  c.add(`<rect x="1" y="1" width="${FULL - 2}" height="${top - 1}" rx="9" fill="${t.empty}"/><rect x="1" y="${top - 10}" width="${FULL - 2}" height="10" fill="${t.empty}"/><line x1="1" x2="${FULL - 1}" y1="${top}" y2="${top}" stroke="${t.border}"/>`);
  [t.levels[4], t.levels[3], t.levels[2]].forEach((f, i) => c.add(`<rect x="${22 + i * 22}" y="16" width="14" height="14" rx="2" fill="${f}"/>`));
  c.text(FULL / 2, 29, `~/${config.username} — git log --graph`, { size: 15, fill: t.muted, anchor: 'middle' });

  const gx = 58, y0 = top + 46, step = 0.45;
  const yEnd = y0 + (items.length - 1) * gap;
  const drawPct = Math.max(4, ((items.length - 1) * step / P) * 100).toFixed(1);
  c.css.push(`@keyframes draw{0%{stroke-dashoffset:1}${drawPct}%{stroke-dashoffset:0}86%{stroke-dashoffset:0}91%,100%{stroke-dashoffset:1}}`);
  c.add(`<line class="${c.a('draw', 0.3)}" x1="${gx}" y1="${y0 - 6}" x2="${gx}" y2="${yEnd - 6}" pathLength="1" stroke-dasharray="1" stroke="${t.levels[3]}" stroke-width="3"/>`);
  items.forEach((it, i) => {
    const y = y0 + i * gap, d = 0.3 + i * step;
    const hash = createHash('sha1').update(`${it.message}\n${it.date}`).digest('hex').slice(0, 7);
    c.add(`<rect class="${c.a('pop', d)}" x="${gx - 8}" y="${y - 14}" width="16" height="16" rx="3" fill="${i === 0 ? t.levels[4] : t.levels[3]}" stroke="${t.card}" stroke-width="3"/>`);
    const spans = [{ s: '* ', fill: t.muted }, { s: hash + ' ', fill: t.shades[5], weight: 700 }];
    if (i === 0) spans.push({ s: '(HEAD -> main) ', fill: t.levels[t.name === 'light' ? 3 : 4], weight: 700 });
    spans.push({ s: truncate(it.message, i === 0 ? 70 : 85) });
    c.spans(gx + 30, y, spans, { size: 18, cls: c.a('fade', d + 0.05) });
    c.text(FULL - 36, y, it.date, { size: 16, fill: t.muted, anchor: 'end', cls: c.a('fade', d + 0.1) });
  });
  return c;
}

function stackCard(t) {
  const items = config.stack.slice(0, 16);
  const perRow = 8, pad = 40, gap = 16, tile = (FULL - pad * 2 - gap * (perRow - 1)) / perRow;
  const rows = Math.ceil(items.length / perRow), top = 78;
  const c = card(FULL, top + rows * (tile + gap) + 22, t, { title: `Stack: ${items.join(', ')}`, period: P });
  c.prompt(pad, 48, 'ls ~/stack');
  items.forEach((name, i) => {
    const x = pad + (i % perRow) * (tile + gap), y = top + Math.floor(i / perRow) * (tile + gap);
    const label = truncate(name, 13);
    c.record(label);
    c.add(`<g class="${c.a('flip', 0.2 + i * 0.12)}">` +
      `<rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="8" fill="${t.empty}" stroke="${t.border}"/>` +
      icon(name, x + tile / 2 - 22, y + 26, 44, t.text) +
      `<text x="${x + tile / 2}" y="${y + tile - 22}" font-size="15" text-anchor="middle" fill="${t.text}" font-weight="400">${esc(label)}</text></g>`);
  });
  return c;
}

function statsCard(t) {
  const s = data.stats;
  const items = [['commits', s.commits], ['PRs', s.pullRequests], ['issues', s.issues], ['stars', s.stars], ['repos', s.repos]];
  const c = card(HALF, 360, t, { title: `GitHub stats: ${items.map(([k, v]) => `${v} ${k}`).join(', ')}${data.sample ? ' (sample data)' : ''}`, period: P, sample: data.sample });
  c.prompt(32, 46, 'git stats');
  const maxRows = 8, sq = 18, g = 4, base = 278, maxN = Math.max(...items.map(i => i[1]), 1);
  items.forEach(([label, n], k) => {
    const cx = 85 + k * 115, rowsN = n > 0 ? Math.max(1, Math.ceil(maxRows * Math.log10(n + 1) / Math.log10(maxN + 1))) : 0;
    const x0 = cx - (3 * sq + 2 * g) / 2;
    for (let r = 0; r < rowsN; r++) {
      const y = base - (r + 1) * (sq + g);
      const fill = t.levels[Math.max(1, 4 - Math.floor((r / maxRows) * 3))];
      c.add(`<g class="${c.a('drop', 0.25 + k * 0.2 + r * 0.07)}">` +
        [0, 1, 2].map(q => `<rect x="${x0 + q * (sq + g)}" y="${y}" width="${sq}" height="${sq}" rx="3" fill="${fill}"/>`).join('') + `</g>`);
    }
    c.add(`<rect x="${x0}" y="${base + 2}" width="${3 * sq + 2 * g}" height="3" fill="${t.border}"/>`);
    const topY = base - rowsN * (sq + g) - 12;
    c.text(cx, topY, fmtNum(n), { size: 20, weight: 700, anchor: 'middle', cls: c.a('fade', 0.4 + k * 0.2 + rowsN * 0.07) });
    c.text(cx, base + 28, label, { size: 15, fill: t.muted, anchor: 'middle' });
  });
  c.text(32, 340, 'commits: last 12 months · others: all time', { size: 12, fill: t.muted });
  return c;
}

function languagesCard(t) {
  const shares = languageShares(data.languages ?? {});
  const c = card(HALF, 360, t, { title: `Languages: ${shares.map(l => `${l.name} ${l.pct}%`).join(', ')}${data.sample ? ' (sample data)' : ''}`, period: P, sample: data.sample });
  c.prompt(32, 46, 'languages');
  const pitch = 25, sz = 21, ox = 32, oy = 76;
  const pal = [t.levels[4], t.levels[3], t.levels[2], t.levels[1], t.text, t.muted];
  const owner = [];
  shares.forEach((l, k) => { for (let i = 0; i < l.pct; i++) owner.push(k); });
  for (let i = 0; i < 100; i++) {
    const x = ox + (i % 10) * pitch, y = oy + Math.floor(i / 10) * pitch;
    c.add(`<rect x="${x}" y="${y}" width="${sz}" height="${sz}" rx="3" fill="${t.empty}"/>`);
    if (owner[i] !== undefined) c.add(`<rect class="${c.a('pop', 0.2 + i * 0.028)}" x="${x}" y="${y}" width="${sz}" height="${sz}" rx="3" fill="${pal[owner[i]]}"/>`);
  }
  const lx = 330;
  shares.forEach((l, k) => {
    const y = 98 + k * 38, d = 0.2 + owner.indexOf(k) * 0.028;
    c.add(`<rect class="${c.a('pop', d)}" x="${lx}" y="${y - 15}" width="18" height="18" rx="3" fill="${pal[k]}"/>`);
    c.text(lx + 30, y, truncate(l.name, 13), { size: 17, cls: c.a('fade', d) });
    c.text(HALF - 32, y, `${l.pct}%`, { size: 17, weight: 700, anchor: 'end', cls: c.a('fade', d) });
  });
  if (!shares.length) c.text(lx, 110, 'No language data yet', { size: 15, fill: t.muted });
  return c;
}

function streakCard(t) {
  const cal = data.calendar;
  const { current, longest } = streaks(cal);
  const total = data.totalContributions ?? cal.reduce((s, d) => s + d.count, 0);
  const lStr = longest.len ? fmtRange(cal[longest.start].date, cal[longest.end].date) : 'none yet';
  const cStr = current.len ? fmtRange(cal[current.start].date, cal[current.end].date) : 'no current streak';
  const c = card(FULL, 300, t, {
    title: `Contributions: ${total} in the last year. Current streak ${current.len} days, longest streak ${longest.len} days (${lStr}).${data.sample ? ' Sample data.' : ''}`,
    period: P, sample: data.sample,
  });
  c.prompt(40, 46, 'git streak');
  const pitch = 16, sz = 13, ox = 40, oy = 100;
  const max = Math.max(...cal.map(d => d.count), 1);
  const firstDow = new Date(cal[0].date + 'T00:00:00Z').getUTCDay();
  const pos = cal.map((d, i) => { const k = i + firstDow; return { col: Math.floor(k / 7), row: k % 7 }; });
  let lastMonth = -1;
  cal.forEach((d, i) => {
    const { col, row } = pos[i];
    const m = Number(d.date.slice(5, 7)) - 1;
    if (row === 0 || i === 0) {
      if (m !== lastMonth && col < 52) { c.text(ox + col * pitch, oy - 12, MONTHS[m], { size: 12, fill: t.muted }); lastMonth = m; }
    }
    const x = ox + col * pitch, y = oy + row * pitch;
    const lvl = d.count === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((d.count / max) * 4)));
    c.add(`<rect x="${x}" y="${y}" width="${sz}" height="${sz}" rx="2.5" fill="${t.empty}"/>`);
    if (lvl) c.add(`<rect class="${c.a('pop', 0.1 + col * 0.025)}" x="${x}" y="${y}" width="${sz}" height="${sz}" rx="2.5" fill="${t.levels[lvl]}"/>`);
  });
  // longest streak lights up one day at a time
  const hi = t.name === 'light' ? t.levels[3] : t.levels[4];
  if (longest.len) {
    const step = Math.min(0.15, 3 / longest.len);
    for (let i = longest.start; i <= longest.end; i++) {
      const { col, row } = pos[i];
      c.add(`<rect class="${c.a('pop', 1.7 + (i - longest.start) * step)}" x="${ox + col * pitch - 1.5}" y="${oy + row * pitch - 1.5}" width="${sz + 3}" height="${sz + 3}" rx="3.5" fill="${hi}"/>`);
    }
  }
  // legend
  const ly = oy + 7 * pitch + 26;
  c.text(ox, ly, 'Less', { size: 12, fill: t.muted });
  t.levels.forEach((f, i) => c.add(`<rect x="${ox + 40 + i * 17}" y="${ly - 11}" width="13" height="13" rx="2.5" fill="${f}"/>`));
  c.text(ox + 40 + 5 * 17 + 6, ly, 'More', { size: 12, fill: t.muted });
  c.add(`<rect x="${ox + 200}" y="${ly - 12}" width="15" height="15" rx="3" fill="${hi}"/>`);
  c.text(ox + 222, ly, 'longest streak', { size: 12, fill: t.muted });

  const px = 920;
  [[fmtNum(total), 'contributions in the last year'], [`${current.len} days`, `current streak · ${cStr}`], [`${longest.len} days`, `longest streak · ${lStr}`]].forEach(([big, sub], k) => {
    const y = 92 + k * 66, d = 0.6 + k * 0.3;
    c.add(`<rect class="${c.a('pop', d)}" x="${px}" y="${y - 22}" width="6" height="48" rx="1" fill="${t.levels[3]}"/>`);
    c.text(px + 20, y, big, { size: 22, weight: 700, cls: c.a('fade', d) });
    c.text(px + 20, y + 22, sub, { size: 13, fill: t.muted, cls: c.a('fade', d + 0.1) });
  });
  return c;
}

function projectsHeadingCard(t) {
  const c = card(FULL, 96, t, { title: 'Projects', period: P });
  c.prompt(40, 56, 'ls ~/projects', 22);
  c.text(300, 56, `${config.projects.length} repositories · click a card to open it`, { size: 16, fill: t.muted });
  for (let i = 0; i < 14; i++) c.add(`<rect class="${c.a('pop', 0.1 + i * 0.06)}" x="${FULL - 40 - (14 - i) * 20}" y="38" width="15" height="15" rx="3" fill="${t.levels[1 + (i % 4)]}"/>`);
  return c;
}

function projectCard(t, p, k) {
  const c = card(HALF, 210, t, { title: `Project ${p.name}: ${p.description} (${p.language}; ${p.tags.join(', ')})`, period: P });
  c.add(`<rect class="${c.a('pop', 0.1)}" x="28" y="31" width="16" height="16" rx="3" fill="${t.levels[3]}"/>`);
  c.text(56, 46, truncate(p.name, 26), { size: 22, weight: 700, cls: c.a('fade', 0.2) });
  for (let i = 0; i < 6; i++) c.add(`<rect class="${c.a('pop', 0.15 + i * 0.08)}" x="${HALF - 30 - (6 - i) * 14}" y="32" width="10" height="10" rx="2" fill="${t.levels[1 + ((i + k) % 4)]}"/>`);
  wrap(p.description, 58, 3).forEach((l, i) => c.text(28, 88 + i * 24, l, { size: 15, fill: t.muted, cls: c.a('fade', 0.35 + i * 0.08) }));
  const by = 176;
  c.add(`<rect x="28" y="${by - 12}" width="14" height="14" rx="3" fill="${t.levels[4]}"/>`);
  c.text(50, by, p.language, { size: 15, cls: c.a('fade', 0.6) });
  let x = 50 + textWidth(p.language, 15) + 24;
  p.tags.slice(0, 3).forEach((tag, i) => {
    const w = textWidth(tag, 13) + 18;
    if (x + w > HALF - 20) return;
    c.record(tag);
    c.add(`<g class="${c.a('pop', 0.7 + i * 0.1)}"><rect x="${x}" y="${by - 17}" width="${w}" height="24" rx="4" fill="${t.empty}" stroke="${t.border}"/><text x="${x + w / 2}" y="${by}" font-size="13" text-anchor="middle" fill="${t.shades[5]}" font-weight="400">${esc(tag)}</text></g>`);
    x += w + 8;
  });
  return c;
}

function linkCard(t, l, k) {
  const c = card(300, 84, t, { title: `${l.label} link`, period: P });
  c.add(`<g class="${c.a('pop', 0.1 + k * 0.1)}">${icon(l.icon ?? l.label, 24, 26, 32, t.text)}</g>`);
  c.text(72, 50, l.label, { size: 21, weight: 700, cls: c.a('fade', 0.2 + k * 0.1) });
  for (let i = 0; i < 4; i++) c.add(`<rect class="${c.a('pop', 0.3 + k * 0.1 + i * 0.08)}" x="${224 + (i % 2) * 18}" y="${26 + Math.floor(i / 2) * 18}" width="14" height="14" rx="3" fill="${t.levels[1 + i]}"/>`);
  return c;
}

function footerCard(t) {
  const c = card(FULL, 170, t, { title: 'git push origin main: Everything up-to-date', period: P });
  const cmd = 'git push origin main';
  c.defs.push(`<clipPath id="ty"><rect class="${c.a('type', 0.2)}" x="40" y="30" width="${textWidth('$ ' + cmd, 20) + 4}" height="34"/></clipPath>`);
  c.add(`<g clip-path="url(#ty)">`);
  c.prompt(40, 56, cmd, 20);
  c.add(`</g>`);
  const n = 50, pitch = 24, by = 82;
  for (let i = 0; i < n; i++) {
    c.add(`<rect x="${40 + i * pitch}" y="${by}" width="19" height="19" rx="3" fill="${t.empty}"/>`);
    c.add(`<rect class="${c.a('pop', 1.4 + i * 0.045)}" x="${40 + i * pitch}" y="${by}" width="19" height="19" rx="3" fill="${t.levels[1 + Math.min(3, Math.floor(i / n * 4))]}"/>`);
  }
  c.text(FULL - 40, 140, '100%', { size: 16, fill: t.muted, anchor: 'end', cls: c.a('fade', 1.4 + n * 0.045) });
  c.text(40, 140, 'Everything up-to-date', { size: 20, weight: 700, fill: t.levels[t.name === 'light' ? 3 : 4], cls: c.a('fade', 1.6 + n * 0.045) });
  return c;
}

// ---------------------------------------------------------------- write
const outDir = join(here, 'cards');
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
const face = await portrait();

const specs = [
  ['header', t => headerCard(t, face)],
  ['about', aboutCard],
  ['stack', stackCard],
  ['stats', statsCard],
  ['languages', languagesCard],
  ['streak', streakCard],
  ['projects', projectsHeadingCard],
  ...config.projects.slice(0, 4).map((p, k) => [`project-${k + 1}`, t => projectCard(t, p, k)]),
  ...config.links.slice(0, 4).map((l, k) => [`link-${k + 1}`, t => linkCard(t, l, k)]),
  ['footer', footerCard],
];

const alts = {};
for (const [name, build] of specs) {
  for (const theme of Object.values(THEMES)) {
    const c = build(theme);
    alts[name] = c.title;
    await writeFile(join(outDir, `${name}-${theme.name}.svg`), await finish(c));
  }
}

// ---------------------------------------------------------------- README
const pic = (name, width, link) => {
  const img = `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alts[name])}"></picture>`;
  return link ? `<a href="${esc(link)}">${img}</a>` : img;
};
const readme = `<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->
<p align="center">
${pic('header', '100%', config.website)}
</p>
<p align="center">
${pic('about', '100%')}
</p>
<p align="center">
${pic('stack', '100%')}
</p>
<p align="center">
${pic('stats', '49%')}
${pic('languages', '49%')}
</p>
<p align="center">
${pic('streak', '100%')}
</p>
<p align="center">
${pic('projects', '100%')}
</p>
${[0, 2].map(i => `<p align="center">\n${config.projects.slice(i, i + 2).map((p, j) => pic(`project-${i + j + 1}`, '49%', p.link)).join('\n')}\n</p>`).join('\n')}
<p align="center">
${config.links.slice(0, 4).map((l, k) => pic(`link-${k + 1}`, '23%', l.url)).join('\n')}
</p>
<p align="center">
${pic('footer', '100%')}
</p>
`;
await writeFile(join(root, 'README.md'), readme);
console.log(`render: wrote ${specs.length * 2} cards${data.sample ? ' (sample data)' : ''} and README.md`);
