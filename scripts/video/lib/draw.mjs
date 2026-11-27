// Tiny drawing library shared by every video scene (pairs with style.css).
//
// Everything here is a pure function returning an HTML/SVG/CSS string, so the same input always gives
// byte-identical output. Nothing reads the clock and nothing uses Math.random.
//
// Animation model: elements carry `data-a="<names>" data-t0="<start s>" data-d="<duration s>"` (see anim()).
// The inlined RUNTIME_JS defines ONE time function, window.__setTime(t), which sets opacity/transform on
// every animated element as a pure function of t. The renderer steps t frame by frame; there are no CSS
// transitions, CSS animations, timers or requestAnimationFrame callbacks.

export const CANVAS = { width: 1080, height: 1920, margin: 48 };

/**
 * Per-site palettes. ASSUMPTION: neutral, high-contrast dark palettes. They reuse the colors of the
 * existing storyboard still renderer (src/legacy/lib/video/stills.ts) so stills and video match; they are
 * NOT taken from the sites' own brand guides. Edit here to re-skin a site; contrast is unit-tested.
 */
export const PALETTES = {
  petducator: {
    name: "PETDUCATOR",
    bg: "#0b3b3c",
    panel: "#145455",
    text: "#ffffff",
    muted: "#bedcda",
    accent: "#ffb84d",
    accentText: "#0b3b3c",
    track: "#306b6c",
  },
  betuber: {
    name: "BETUBER",
    bg: "#1b1440",
    panel: "#2b225c",
    text: "#ffffff",
    muted: "#d0caee",
    accent: "#b8f25b",
    accentText: "#1b1440",
    track: "#483e80",
  },
};

export const SITES = Object.keys(PALETTES);

const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgbHex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const mixRgb = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Same derivation as brandPalette() in src/legacy/lib/video/brand.ts (a test compares them). */
export function paletteFromBrand(brand) {
  const bg = hexRgb(brand.bg);
  const white = [255, 255, 255];
  return {
    name: brand.name.toUpperCase(),
    bg: rgbHex(bg),
    panel: rgbHex(mixRgb(bg, white, 0.12)),
    text: "#ffffff",
    muted: rgbHex(mixRgb(white, bg, 0.2)),
    accent: brand.accent.toLowerCase(),
    accentText: rgbHex(bg),
    track: rgbHex(mixRgb(bg, white, 0.25)),
  };
}

/** The palette of a storyboard: its brand when it has one, else the built-in site palette. */
export function paletteFor(storyboard) {
  if (storyboard.brand) return paletteFromBrand(storyboard.brand);
  const p = PALETTES[storyboard.site];
  if (!p) throw new Error(`Unknown site "${storyboard.site}" and no brand`);
  return p;
}

/** Foreground/background pairs that carry text or icons; each must be >= 4.5:1 (checked in tests). */
export const PALETTE_TEXT_PAIRS = [
  ["text", "bg"],
  ["text", "panel"],
  ["muted", "bg"],
  ["muted", "panel"],
  ["accent", "bg"],
  ["accent", "panel"],
  ["accentText", "accent"],
];

/** Escapes text for use in HTML text nodes and double-quoted attributes. */
export function esc(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** `:root{...}` block with the palette of one site. */
export function paletteCss(site) {
  const p = PALETTES[site];
  if (!p) throw new Error(`Unknown site "${site}". Expected one of: ${SITES.join(", ")}.`);
  return `:root{--bg:${p.bg};--panel:${p.panel};--text:${p.text};--muted:${p.muted};--accent:${p.accent};--accent-text:${p.accentText};--track:${p.track};}`;
}

// ---------------------------------------------------------------- animation

export const ANIMATIONS = [
  "fade", // opacity 0 -> 1
  "slide-up", // rises into place
  "slide-down",
  "slide-left", // enters from the right, moving left
  "slide-right",
  "scale", // grows from 60% to 100%
  "scale-down", // shrinks from 140% to 100%
  "progress", // scaleX 0 -> 1 (linear when data-lin is set)
  "bob", // ambient: gentle vertical float, 3 s period
  "pulse", // ambient: gentle size pulse, 2 s period
  "spin", // ambient: slow rotation, 20 deg per second
];

/**
 * Attribute string that animates an element. `names` is a name or array of names from ANIMATIONS.
 * t0 = start (s), d = duration of the entrance (s), linear = no easing (used by the progress bar).
 */
export function anim(names, { t0 = 0, d = 0.6, linear = false } = {}) {
  const list = (Array.isArray(names) ? names : [names]).filter(Boolean);
  for (const n of list) {
    if (!ANIMATIONS.includes(n)) throw new Error(`Unknown animation "${n}".`);
  }
  if (list.length === 0) return "";
  return `data-a="${list.join(" ")}" data-t0="${num(t0)}" data-d="${num(d)}"${linear ? " data-lin=\"1\"" : ""}`;
}

function num(n) {
  return String(Math.round(n * 1000) / 1000);
}

/**
 * Inlined into every scene page. Defines window.__setTime(t): the single source of time. Calling it with
 * the same t always yields the same pixels. Values are rounded to 3 decimals so that float formatting can
 * never differ between runs.
 */
export const RUNTIME_JS = `(function () {
  var els = Array.prototype.slice.call(document.querySelectorAll('[data-a]'));
  function r(x) { return Math.round(x * 1000) / 1000; }
  function clamp(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function ease(x) { x = clamp(x); return 1 - Math.pow(1 - x, 3); }
  window.__setTime = function (t) {
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var names = el.getAttribute('data-a').split(' ');
      var t0 = parseFloat(el.getAttribute('data-t0')) || 0;
      var d = parseFloat(el.getAttribute('data-d')) || 0.6;
      var raw = clamp((t - t0) / d);
      var p = el.getAttribute('data-lin') ? raw : ease(raw);
      var op = 1, tx = 0, ty = 0, sx = 1, sy = 1, rot = 0;
      for (var k = 0; k < names.length; k++) {
        var n = names[k];
        if (n === 'fade') op *= p;
        else if (n === 'slide-up') ty += (1 - p) * 80;
        else if (n === 'slide-down') ty -= (1 - p) * 80;
        else if (n === 'slide-left') tx += (1 - p) * 120;
        else if (n === 'slide-right') tx -= (1 - p) * 120;
        else if (n === 'scale') { var s = 0.6 + 0.4 * p; sx *= s; sy *= s; op *= p; }
        else if (n === 'scale-down') { var s2 = 1.4 - 0.4 * p; sx *= s2; sy *= s2; op *= p; }
        else if (n === 'progress') sx *= p;
        else if (n === 'bob') ty += Math.sin(Math.max(0, t - t0) * 2 * Math.PI / 3) * 14;
        else if (n === 'pulse') { var s3 = 1 + 0.04 * Math.sin(Math.max(0, t - t0) * 2 * Math.PI / 2); sx *= s3; sy *= s3; }
        else if (n === 'spin') rot += Math.max(0, t - t0) * 20;
      }
      el.style.opacity = String(r(op));
      el.style.transform = 'translate(' + r(tx) + 'px,' + r(ty) + 'px) rotate(' + r(rot) + 'deg) scale(' + r(sx) + ',' + r(sy) + ')';
    }
  };
  window.__setTime(0);
})();`;

// ---------------------------------------------------------------- blocks

/** Small brand + counter row. Text ids: "brand", "count". */
export function topBar({ brand, count, t0 = 0 }) {
  return (
    `<div class="topbar">` +
    `<div class="brand" data-text="brand" ${anim("fade", { t0, d: 0.5 })}>${esc(brand)}</div>` +
    `<div class="count" data-text="count" ${anim("fade", { t0, d: 0.5 })}>${esc(count)}</div>` +
    `</div>`
  );
}

/** Storyboard title, shown small on every scene. Text id: "title". */
export function titleBlock(text, { t0 = 0.1 } = {}) {
  return `<div class="title-block" data-text="title" ${anim(["fade", "slide-down"], { t0, d: 0.6 })}>${esc(text)}</div>`;
}

/** Caption size class from its length: short captions are bigger. Deterministic. */
export function captionSize(text) {
  const n = [...String(text)].length;
  if (n <= 28) return "size-l";
  if (n <= 48) return "size-m";
  return "size-s";
}

/** Large phone-readable caption in a solid panel. Text id: "caption". */
export function captionBlock(text, { t0 = 0.3 } = {}) {
  return (
    `<div class="caption" ${anim(["fade", "slide-up"], { t0, d: 0.7 })}>` +
    `<div class="caption-text ${captionSize(text)}" data-text="caption">${esc(text)}</div>` +
    `</div>`
  );
}

/**
 * Absolutely positioned decorative shape inside .hero (or any positioned parent).
 * kind: circle | ring | rect | round | pill | dots. color: accent | panel | track | muted.
 * x, y, w, h are CSS lengths (numbers are px). `border` is the ring thickness in px.
 */
export function shape(kind, { x = 0, y = 0, w = 100, h = 100, color = "panel", rotate = 0, border = 16, animation = null, t0 = 0, d = 0.6 } = {}) {
  const kinds = ["circle", "ring", "rect", "round", "pill", "dots"];
  if (!kinds.includes(kind)) throw new Error(`Unknown shape "${kind}".`);
  const len = (v) => (typeof v === "number" ? `${num(v)}px` : v);
  const style =
    `left:${len(x)};top:${len(y)};width:${len(w)};height:${len(h)};` +
    (kind === "ring" ? `border-width:${num(border)}px;` : "") +
    (rotate ? `transform:rotate(${num(rotate)}deg);` : "");
  return `<div class="shape ${kind} c-${color}" style="${style}" ${animation ? anim(animation, { t0, d }) : ""}></div>`;
}

// ---------------------------------------------------------------- icons

// 96x96 viewBox, drawn with fill=currentColor unless a shape says otherwise. No text glyphs: icons are
// geometry only, so they never count as text boxes in the layout checks.
const ICONS = {
  paw:
    `<ellipse cx="22" cy="42" rx="9" ry="12"/><ellipse cx="38" cy="25" rx="9" ry="12"/>` +
    `<ellipse cx="58" cy="25" rx="9" ry="12"/><ellipse cx="74" cy="42" rx="9" ry="12"/>` +
    `<path d="M48 50c-13 0-24 13-24 24 0 8 8 11 15 8 6-2 12-2 18 0 7 3 15 0 15-8 0-11-11-24-24-24z"/>`,
  bone:
    `<g transform="rotate(-35 48 48)"><rect x="22" y="40" width="52" height="16" rx="6"/>` +
    `<circle cx="22" cy="38" r="10"/><circle cx="22" cy="58" r="10"/><circle cx="74" cy="38" r="10"/><circle cx="74" cy="58" r="10"/></g>`,
  drop: `<path d="M48 8C48 8 20 40 20 60a28 28 0 0 0 56 0C76 40 48 8 48 8z"/>`,
  heart: `<path d="M48 84C20 64 10 48 10 34a20 20 0 0 1 38-9 20 20 0 0 1 38 9c0 14-10 30-38 50z"/>`,
  cross: `<path d="M36 10h24v26h26v24H60v26H36V60H10V36h26z"/>`,
  brush:
    `<rect x="12" y="14" width="72" height="34" rx="10"/>` +
    `<rect x="20" y="52" width="8" height="26" rx="4"/><rect x="34" y="52" width="8" height="26" rx="4"/>` +
    `<rect x="48" y="52" width="8" height="26" rx="4"/><rect x="62" y="52" width="8" height="26" rx="4"/>` +
    `<rect x="76" y="52" width="8" height="26" rx="4"/>`,
  calendar:
    `<rect x="10" y="16" width="76" height="70" rx="10"/><rect x="24" y="6" width="9" height="20" rx="4"/><rect x="63" y="6" width="9" height="20" rx="4"/>` +
    `<g class="icon-cut"><rect x="20" y="40" width="14" height="12" rx="2"/><rect x="41" y="40" width="14" height="12" rx="2"/>` +
    `<rect x="62" y="40" width="14" height="12" rx="2"/><rect x="20" y="60" width="14" height="12" rx="2"/><rect x="41" y="60" width="14" height="12" rx="2"/></g>`,
  clock:
    `<circle cx="48" cy="48" r="38"/><path class="icon-cut" d="M44 24h8v24l16 10-4 7-20-12z"/>`,
  chart:
    `<rect x="10" y="52" width="16" height="32" rx="3"/><rect x="32" y="34" width="16" height="50" rx="3"/>` +
    `<rect x="54" y="42" width="16" height="42" rx="3"/><rect x="76" y="14" width="12" height="70" rx="3"/>`,
  ball:
    `<circle cx="48" cy="48" r="38"/>` +
    `<g class="icon-cut"><path d="M48 32l15 11-6 18H39l-6-18z"/><path d="M46 8h4v14h-4zM8 46v4h14v-4zM74 46v4h14v-4zM20 78l3 3 10-10-3-3zM76 78l-3 3-10-10 3-3z"/></g>`,
  trophy:
    `<path d="M26 10h44v24a22 22 0 0 1-44 0z"/><path d="M26 16H10c0 16 6 26 18 28v-8c-6-3-9-9-10-14h8zM70 16h16c0 16-6 26-18 28v-8c6-3 9-9 10-14h-8z"/>` +
    `<rect x="42" y="54" width="12" height="16"/><rect x="28" y="72" width="40" height="12" rx="4"/>`,
  shield:
    `<path d="M48 8l34 12v24c0 22-14 38-34 44C28 82 14 66 14 44V20z"/>` +
    `<path class="icon-cut" d="M32 46l12 12 22-24-6-5-16 18-6-6z"/>`,
  phone:
    `<rect x="24" y="6" width="48" height="84" rx="10"/>` +
    `<rect class="icon-cut" x="30" y="18" width="36" height="52" rx="3"/><circle class="icon-cut" cx="48" cy="80" r="4"/>`,
  bulb:
    `<path d="M48 6a28 28 0 0 0-16 51c3 3 4 6 4 10h24c0-4 1-7 4-10A28 28 0 0 0 48 6z"/>` +
    `<rect x="35" y="72" width="26" height="7" rx="3"/><rect x="39" y="82" width="18" height="7" rx="3"/>`,
  star: `<path d="M48 6l12 28 30 3-23 20 7 30-26-16-26 16 7-30L6 37l30-3z"/>`,
  question:
    `<path d="M32 36c0-10 7-18 17-18s17 7 17 16c0 13-18 14-18 30" fill="none" stroke="currentColor" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<circle cx="48" cy="80" r="7"/>`,
  check:
    `<path d="M16 50l22 22 42-46" fill="none" stroke="currentColor" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>`,
  arrow:
    `<path d="M14 48h62M54 24l24 24-24 24" fill="none" stroke="currentColor" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>`,
};

export const ICON_NAMES = Object.keys(ICONS);

/** Inline SVG icon, `size` px square, painted with CSS currentColor (set via color: accent|text). */
export function icon(name, { size = 280, color = "accent", animation = null, t0 = 0, d = 0.6 } = {}) {
  if (!ICONS[name]) throw new Error(`Unknown icon "${name}". Expected one of: ${ICON_NAMES.join(", ")}.`);
  return (
    `<svg class="icon icon-${color}" viewBox="0 0 96 96" width="${num(size)}" height="${num(size)}" fill="currentColor" aria-hidden="true" ` +
    `${animation ? anim(animation, { t0, d }) : ""}>${ICONS[name]}</svg>`
  );
}

/** Scene-long progress bar near the bottom: fills linearly from 0 to 100% over `seconds`. */
export function progressBar({ seconds }) {
  return `<div class="bar-track"><div class="bar-fill" ${anim("progress", { t0: 0, d: seconds, linear: true })}></div></div>`;
}

/** Short progress bar inside the hero area that fills over `d` seconds starting at `t0`. */
export function heroProgress({ t0 = 0.6, d = 3 } = {}) {
  return `<div class="hero-bar"><div class="bar-fill" ${anim("progress", { t0, d })}></div></div>`;
}

// ---------------------------------------------------------------- document

/** Full HTML document. `css` is the content of style.css; `body` is the markup inside .scene. */
export function documentHtml({ site, css, body }) {
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=1080,height=1920">` +
    `<style>${paletteCss(site)}\n${css}</style></head>` +
    `<body><div class="scene" data-site="${esc(site)}">${body}</div>` +
    `<script>${RUNTIME_JS}</script></body></html>`
  );
}
