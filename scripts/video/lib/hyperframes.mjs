// Storyboard -> HyperFrames project (https://github.com/heygen-com/hyperframes): one index.html with a paused
// GSAP timeline on window.__timelines. Pure and deterministic: same storyboard + preset = same bytes.
// HyperFrames renders it frame by frame in headless Chrome; scene timing comes from data-start/data-duration.
import { PALETTES, esc } from "./draw.mjs";

export const HYPERFRAMES_VERSION = "0.9.102";
export const WIDTH = 1080;
export const HEIGHT = 1920;

/** The site shown on the last scene. */
export const SITE_URLS = { petducator: "petducator.com", betuber: "betuber.com" };

/**
 * Style presets. Colors come from the site palette (contrast-tested in draw.mjs); a preset only decides how
 * they are used and how things move, so adding a look is adding an entry here.
 */
export const PRESETS = {
  clean: { label: "Clean", ground: "gradient", enter: "rise", headlineWeight: 900, caseStyle: "none" },
  bold: { label: "Bold", ground: "accent", enter: "pop", headlineWeight: 900, caseStyle: "uppercase" },
  calm: { label: "Calm", ground: "panel", enter: "fade", headlineWeight: 800, caseStyle: "none" },
};
export const PRESET_NAMES = Object.keys(PRESETS);

const NUMBER_LEAD = /^\s*([$€£]?\d[\d.,]*\s?(?:%|x|k|m|\+)?)(?=\s|$)/i;

/** Pick a layout per scene from the caption alone: title, stat (leading number), or cta (last scene). */
export function deriveLayouts(storyboard) {
  const n = storyboard.scenes.length;
  return storyboard.scenes.map((scene, i) => {
    const caption = String(scene.caption).trim();
    if (i === n - 1) return { layout: "cta", headline: caption };
    const m = i > 0 ? NUMBER_LEAD.exec(caption) : null;
    if (m && caption.length > m[0].length) return { layout: "stat", stat: m[1].trim(), headline: caption.slice(m[0].length).trim() };
    return { layout: "title", headline: caption };
  });
}

const r2 = (n) => Math.round(n * 100) / 100;

function colors(site, presetName) {
  const p = PALETTES[site];
  const preset = PRESETS[presetName];
  if (preset.ground === "accent") return { bg: p.accent, bg2: p.accent, ink: p.accentText, accent: p.accentText, chip: p.bg, chipInk: p.accent };
  if (preset.ground === "panel") return { bg: p.panel, bg2: p.panel, ink: p.text, accent: p.accent, chip: p.accent, chipInk: p.accentText };
  return { bg: p.bg, bg2: p.panel, ink: p.text, accent: p.accent, chip: p.accent, chipInk: p.accentText };
}

function enterTween(kind, sel, at) {
  if (kind === "pop") return `tl.fromTo("${sel}", { scale: 0.85, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: "back.out(1.7)" }, ${at});`;
  if (kind === "fade") return `tl.fromTo("${sel}", { opacity: 0 }, { opacity: 1, duration: 0.7, ease: "power1.out" }, ${at});`;
  return `tl.fromTo("${sel}", { y: 70, opacity: 0 }, { y: 0, opacity: 1, duration: 0.6, ease: "power3.out" }, ${at});`;
}

export function buildHyperframesHtml(storyboard, presetName = "clean") {
  if (!PALETTES[storyboard.site]) throw new Error(`unknown site ${storyboard.site}`);
  const preset = PRESETS[presetName];
  if (!preset) throw new Error(`unknown preset ${presetName} (use ${PRESET_NAMES.join(", ")})`);
  const c = colors(storyboard.site, presetName);
  const layouts = deriveLayouts(storyboard);
  const total = storyboard.scenes.reduce((s, x) => s + x.seconds, 0);
  const brand = PALETTES[storyboard.site].name;
  const url = SITE_URLS[storyboard.site] ?? "";
  let cursor = 0;
  const sections = [];
  const tweens = [];
  storyboard.scenes.forEach((scene, i) => {
    const l = layouts[i];
    const id = `s${i + 1}`;
    const start = r2(cursor);
    const end = r2(cursor + scene.seconds);
    const inner = [];
    if (l.layout === "stat") inner.push(`<div class="stat">${esc(l.stat)}</div>`);
    inner.push(`<h1 class="headline">${esc(l.headline)}</h1>`);
    if (l.layout === "cta" && url) inner.push(`<div class="pill">${esc(url)}</div>`);
    sections.push(
      `<section id="${id}" class="clip scene" data-start="${start}" data-duration="${scene.seconds}" data-track-index="${i}"><div class="stack">${inner.join("")}</div><div class="count">${i + 1} / ${storyboard.scenes.length}</div></section>`,
    );
    tweens.push(
      `tl.fromTo("#${id}", { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "power1.out" }, ${start});`,
      enterTween(preset.enter, `#${id} .headline`, r2(start + 0.15)),
    );
    if (l.layout === "stat") tweens.push(`tl.fromTo("#${id} .stat", { scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.7, ease: "back.out(1.6)" }, ${start});`);
    if (l.layout === "cta" && url) tweens.push(`tl.fromTo("#${id} .pill", { scale: 0.8, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: "back.out(1.8)" }, ${r2(start + 0.9)});`);
    if (i < storyboard.scenes.length - 1) tweens.push(`tl.to("#${id}", { opacity: 0, duration: 0.3, ease: "power1.in" }, ${r2(end - 0.3)});`);
    cursor += scene.seconds;
  });
  const transform = preset.caseStyle === "uppercase" ? "uppercase" : "none";
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${WIDTH}, height=${HEIGHT}" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      :root { --bg: ${c.bg}; --bg2: ${c.bg2}; --ink: ${c.ink}; --accent: ${c.accent}; --chip: ${c.chip}; --chip-ink: ${c.chipInk}; }
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; background: var(--bg); }
      #root { position: relative; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; color: var(--ink);
        font-family: "Inter", "Helvetica Neue", Arial, sans-serif;
        background: radial-gradient(120% 90% at 20% 10%, var(--bg2) 0%, var(--bg) 70%); }
      .brand { position: absolute; top: 96px; left: 72px; font-size: 36px; font-weight: 800; letter-spacing: 0.12em; color: var(--accent); z-index: 5; }
      .bar { position: absolute; left: 0; bottom: 0; width: ${WIDTH}px; height: 12px; background: var(--accent); transform-origin: left; z-index: 5; }
      .scene { position: absolute; inset: 0; opacity: 0; display: flex; flex-direction: column; justify-content: center; padding: 200px 72px 260px; }
      .stack { display: flex; flex-direction: column; gap: 40px; align-items: flex-start; }
      .headline { font-size: 96px; line-height: 1.08; font-weight: ${preset.headlineWeight}; letter-spacing: -0.02em; text-transform: ${transform}; }
      .stat { font-size: 300px; line-height: 1; font-weight: 900; color: var(--accent); letter-spacing: -0.04em; }
      .pill { font-size: 56px; font-weight: 800; padding: 24px 48px; border-radius: 999px; background: var(--chip); color: var(--chip-ink); }
      .count { position: absolute; right: 72px; bottom: 60px; font-size: 32px; font-weight: 700; opacity: 0.7; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${WIDTH}" data-height="${HEIGHT}">
      <div class="brand">${esc(brand)}</div>
      <div class="bar" id="bar"></div>
      ${sections.join("\n      ")}
    </div>
    <script>
      const tl = gsap.timeline({ paused: true });
      tl.fromTo("#bar", { scaleX: 0 }, { scaleX: 1, duration: ${total}, ease: "none" }, 0);
      ${tweens.join("\n      ")}
      window.__timelines["main"] = tl;
      tl.seek(0);
    </script>
  </body>
</html>
`;
}
