// Shared SVG building blocks: themes, card builder, font embedding, icons, animations.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const require = createRequire(import.meta.url);

// ---------- colours ----------
const BASE = {
  light: {
    card: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', muted: '#7A5E5A',
    levels: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'],
    glow: '#FFFFFF',
  },
  dark: {
    card: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', muted: '#A98F8B',
    levels: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
    glow: '#FFD9D6',
  },
};

const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const toHex = rgb => '#' + rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
function rampAt(stops, t) {
  const p = t * (stops.length - 1), i = Math.min(Math.floor(p), stops.length - 2), f = p - i;
  const a = hex(stops[i]), b = hex(stops[i + 1]);
  return toHex(a.map((v, k) => v + (b[k] - v) * f));
}

export const THEMES = Object.fromEntries(Object.entries(BASE).map(([name, t]) => {
  // 7 shades of the accent, faint -> strong, built from the 4 non-empty squares.
  const shades = Array.from({ length: 7 }, (_, i) => rampAt(t.levels.slice(1), i / 6));
  return [name, { name, ...t, empty: t.levels[0], shades }];
}));

// ---------- text helpers ----------
export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const CHAR_W = 0.6; // JetBrains Mono advance width per em
export const textWidth = (s, size) => [...String(s)].length * size * CHAR_W;
export function wrap(text, maxChars, maxLines = 3) {
  const words = String(text).split(/\s+/), lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > maxChars && line) { lines.push(line); line = w; }
    else line = (line + ' ' + w).trim();
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].slice(0, maxChars - 1).replace(/\s+\S*$/, '') + '…';
    return kept;
  }
  return lines;
}
export const truncate = (s, n) => ([...s].length > n ? [...s].slice(0, n - 1).join('') + '…' : s);

// ---------- font ----------
const fontFiles = {
  400: require.resolve('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2'),
  700: require.resolve('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2'),
};
const fontCache = {};
async function fontFace(weight, chars) {
  if (!chars.size) return '';
  fontCache[weight] ??= await readFile(fontFiles[weight]);
  const text = [...chars].sort().join('');
  const sub = await subsetFont(fontCache[weight], text, { targetFormat: 'woff2' });
  return `@font-face{font-family:'JBM';font-weight:${weight};src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2')}`;
}

// ---------- animation ----------
// Every animated element loops with the card period P. Its delay says when it builds;
// it holds until 86% of its own cycle, clears, and builds again one period later.
// Without animation (or with reduced motion) every element shows its finished state.
function animCss(P, extra) {
  return `
.pop,.flip,.drop,.fade,.noise,.draw,.type,.sweep{animation-duration:${P}s;animation-iteration-count:infinite;animation-fill-mode:both}
.pop,.flip,.drop{transform-box:fill-box;transform-origin:center}
.pop{animation-name:pop;animation-timing-function:cubic-bezier(.3,1.5,.5,1)}
.flip{animation-name:flip;animation-timing-function:ease-out}
.drop{animation-name:drop;animation-timing-function:cubic-bezier(.4,1.4,.6,1)}
.fade{animation-name:fade;animation-timing-function:ease-out}
.noise{animation-name:noise;animation-timing-function:linear}
.draw{animation-name:draw;animation-timing-function:linear}
.type{animation-name:type;transform-box:fill-box;transform-origin:left;animation-timing-function:steps(24,end)}
.sweep{animation-name:sweep;animation-timing-function:ease-in-out}
@keyframes pop{0%{opacity:0;transform:scale(.2)}3%{opacity:1;transform:scale(1)}86%{opacity:1;transform:scale(1)}91%,100%{opacity:0;transform:scale(.2)}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}4%{opacity:1;transform:scaleX(1)}86%{opacity:1;transform:scaleX(1)}91%,100%{opacity:0;transform:scaleX(0)}}
@keyframes drop{0%{opacity:0;transform:translateY(-70px)}4%{opacity:1;transform:translateY(0)}86%{opacity:1;transform:translateY(0)}91%,100%{opacity:0;transform:translateY(0)}}
@keyframes fade{0%{opacity:0}4%{opacity:1}86%{opacity:1}91%,100%{opacity:0}}
@keyframes noise{0%{opacity:0}2%{opacity:1}12%{opacity:1}18%,100%{opacity:0}}
@keyframes type{0%{transform:scaleX(0)}9%{transform:scaleX(1)}86%{transform:scaleX(1)}91%,100%{transform:scaleX(0)}}
${extra}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;
}

// ---------- card builder ----------
export function card(w, h, theme, { title, period = 12, sample = false } = {}) {
  const c = { w, h, t: theme, title, period, body: [], defs: [], css: [], chars: { 400: new Set(), 700: new Set() }, delays: new Set() };

  /** class list for an animated element: kind + quantised delay class */
  c.a = (kind, delay) => {
    const d = Math.max(0, Math.round(delay * 50) / 50);
    c.delays.add(d);
    return `${kind} d${Math.round(d * 100)}`;
  };
  c.add = s => c.body.push(s);
  c.record = (s, weight = 400) => { for (const ch of String(s)) c.chars[weight >= 700 ? 700 : 400].add(ch); };
  c.text = (x, y, s, { size = 16, weight = 400, fill = theme.text, anchor = 'start', cls = '', attrs = '' } = {}) => {
    c.record(s, weight);
    c.add(`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${cls ? ` class="${cls}"` : ''}${attrs}>${esc(s)}</text>`);
  };
  /** one line of mixed-colour text: spans = [{ s, fill, weight }] */
  c.spans = (x, y, spans, { size = 16, cls = '', anchor = 'start' } = {}) => {
    const inner = spans.map(sp => {
      c.record(sp.s, sp.weight ?? 400);
      return `<tspan fill="${sp.fill ?? theme.text}" font-weight="${sp.weight ?? 400}">${esc(sp.s)}</tspan>`;
    }).join('');
    c.add(`<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" xml:space="preserve"${cls ? ` class="${cls}"` : ''}>${inner}</text>`);
  };
  c.prompt = (x, y, cmd, size = 18) => c.spans(x, y, [{ s: '$ ', fill: theme.shades[5], weight: 700 }, { s: cmd, weight: 700 }], { size });
  if (sample) c.sampleBadge = true;
  return c;
}

export async function finish(c) {
  const { w, h, t } = c;
  if (c.sampleBadge) {
    const label = 'Sample data', bw = textWidth(label, 12) + 20;
    c.record(label);
    c.add(`<g><rect x="${w - bw - 16}" y="14" width="${bw}" height="24" rx="4" fill="${t.card}" stroke="${t.shades[3]}"/><text x="${w - bw / 2 - 16}" y="30" font-size="12" fill="${t.shades[5]}" text-anchor="middle">${label}</text></g>`);
  }
  const fonts = (await fontFace(400, c.chars[400])) + (await fontFace(700, c.chars[700]));
  const delays = [...c.delays].sort((a, b) => a - b).map(d => `.d${Math.round(d * 100)}{animation-delay:${d}s}`).join('');
  const css = `${fonts}text{font-family:'JBM',ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-ligatures:none}${animCss(c.period, c.css.join(''))}${delays}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(c.title)}">` +
    `<title>${esc(c.title)}</title><style>${css}</style>` +
    (c.defs.length ? `<defs>${c.defs.join('')}</defs>` : '') +
    `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="10" fill="${t.card}" stroke="${t.border}"/>` +
    c.body.join('') + `</svg>`;
}

// ---------- icons ----------
const bySlug = new Map(Object.values(simpleIcons).filter(i => i && i.slug).map(i => [i.slug, i]));
export const slugify = name => String(name).toLowerCase().replace(/\+/g, 'plus').replace(/\./g, 'dot').replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');

// Simple line icons (24x24, stroked) for anything simple-icons doesn't have.
const LINE = {
  email: 'M3 6h18v12H3z M3 7l9 6 9-6',
  linkedin: 'M3 3h18v18H3z M8 10v7 M8 7v.5 M12 17v-7 M12 13.5a3 3 0 0 1 6 0V17',
  chart: 'M5 20V11 M11 20V5 M17 20v-7 M3 21h18',
  code: 'M8 7l-5 5 5 5 M16 7l5 5-5 5 M14 4l-4 16',
};
const LINE_ALIAS = { email: 'email', mail: 'email', linkedin: 'linkedin', powerbi: 'chart', excel: 'chart', spss: 'chart', stata: 'chart' };

export function hasBrandIcon(name) { return bySlug.has(slugify(name)); }

/** Draws an icon inside a size x size box at (x, y). */
export function icon(name, x, y, size, color) {
  const slug = slugify(name);
  const s = size / 24;
  const si = bySlug.get(slug);
  if (si) return `<path transform="translate(${x} ${y}) scale(${s})" d="${si.path}" fill="${color}"/>`;
  const d = LINE[LINE_ALIAS[slug] ?? 'code'];
  return `<path transform="translate(${x} ${y}) scale(${s})" d="${d}" fill="none" stroke="${color}" stroke-width="${(1.8 / s * (size / 24)).toFixed(2)}" stroke-linecap="square" stroke-linejoin="miter"/>`;
}
