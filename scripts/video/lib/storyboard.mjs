// Plain-JS validation of the storyboard JSON that reaches the render workflow. It is the pure part used by
// scripts/video/validate-storyboard.mjs (the workflow "plan" job) and by render-scene.mjs/assemble.mjs.
// The full rules (claims, question/CTA rules) live in src/legacy/lib/video/storyboard.ts and ran before the
// storyboard was approved; here we only enforce what the renderer and the cost estimate depend on.
// The limits below are copied from STORYBOARD_LIMITS; a unit test compares them to the TypeScript source.

export const LIMITS = {
  minScenes: 4,
  maxScenes: 8,
  minSceneSeconds: 7,
  maxSceneSeconds: 10,
  minTotalSeconds: 30,
  maxTotalSeconds: 60,
  maxCaptionChars: 80,
  maxTitleChars: 100,
  maxDescriptionChars: 300,
};
export const SITES = ["petducator", "betuber"];
export const SITE_SLUG = /^[a-z0-9][a-z0-9-]{1,31}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
export const MODES = ["explainer", "promo"];
export const MAX_DECODED_BYTES = 64 * 1024;

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function textIssue(value, label, max, issues) {
  if (typeof value !== "string" || value.trim().length === 0) {
    issues.push(`${label} must be a non-empty string`);
  } else if ([...value.trim()].length > max) {
    issues.push(`${label} is longer than ${max} characters`);
  }
}

/**
 * Validates the shape of a storyboard. Returns { ok: true, storyboard } with ONLY the known fields
 * (trimmed strings; unknown keys are dropped) or { ok: false, issues: string[] }. Issue messages never
 * echo storyboard text, only field names and numbers.
 */
export function validateStoryboardShape(input) {
  const issues = [];
  if (!isPlainObject(input)) return { ok: false, issues: ["storyboard must be a JSON object"] };

  if (!MODES.includes(input.mode)) issues.push(`mode must be one of: ${MODES.join(", ")}`);
  if (typeof input.site !== "string" || !SITE_SLUG.test(input.site)) issues.push("site must be a short lowercase slug");
  let brand;
  if (input.brand !== undefined) {
    const b = input.brand;
    if (!isPlainObject(b) || typeof b.name !== "string" || !b.name.trim() || b.name.length > 24) issues.push("brand.name must be 1..24 characters");
    else if (!HEX.test(b.bg) || !HEX.test(b.accent)) issues.push("brand.bg and brand.accent must be #rrggbb colors");
    else {
      brand = { name: b.name.trim(), bg: b.bg, accent: b.accent };
      if (typeof b.url === "string" && b.url.trim()) brand.url = b.url.trim().slice(0, 60);
    }
  } else if (!SITES.includes(input.site)) issues.push(`site "${input.site}" needs a brand (name and colors)`);
  textIssue(input.title, "title", LIMITS.maxTitleChars, issues);

  if (!Array.isArray(input.scenes)) {
    issues.push("scenes must be an array");
    return { ok: false, issues };
  }
  const n = input.scenes.length;
  if (n < LIMITS.minScenes || n > LIMITS.maxScenes) {
    issues.push(`scenes must have ${LIMITS.minScenes}..${LIMITS.maxScenes} items (got ${n})`);
  }

  let total = 0;
  input.scenes.forEach((s, i) => {
    const at = `scenes[${i}]`;
    if (!isPlainObject(s)) {
      issues.push(`${at} must be an object`);
      return;
    }
    if (s.index !== i + 1) issues.push(`${at}.index must be ${i + 1} (indexes run 1..n in order)`);
    if (!Number.isInteger(s.seconds) || s.seconds < LIMITS.minSceneSeconds || s.seconds > LIMITS.maxSceneSeconds) {
      issues.push(`${at}.seconds must be an integer ${LIMITS.minSceneSeconds}..${LIMITS.maxSceneSeconds}`);
    } else {
      total += s.seconds;
    }
    textIssue(s.caption, `${at}.caption`, LIMITS.maxCaptionChars, issues);
    textIssue(s.visual, `${at}.visual`, LIMITS.maxDescriptionChars, issues);
    textIssue(s.motion, `${at}.motion`, LIMITS.maxDescriptionChars, issues);
  });

  if (issues.length === 0 && (total < LIMITS.minTotalSeconds || total > LIMITS.maxTotalSeconds)) {
    issues.push(`total length is ${total}s; it must be ${LIMITS.minTotalSeconds}..${LIMITS.maxTotalSeconds}s`);
  }
  if (issues.length) return { ok: false, issues };

  return {
    ok: true,
    storyboard: {
      mode: input.mode,
      site: input.site,
      ...(brand ? { brand } : {}),
      title: input.title.trim(),
      scenes: input.scenes.map((s) => ({
        index: s.index,
        seconds: s.seconds,
        caption: s.caption.trim(),
        visual: s.visual.trim(),
        motion: s.motion.trim(),
      })),
    },
  };
}

/** Decodes a base64 string to a parsed JSON value. Returns { ok, value } or { ok: false, issue }. */
export function decodeStoryboardB64(b64) {
  const compact = String(b64 ?? "").replace(/\s+/g, "");
  if (compact.length === 0) return { ok: false, issue: "storyboard_b64 is empty" };
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) return { ok: false, issue: "storyboard_b64 is not valid base64" };
  const buf = Buffer.from(compact, "base64");
  if (buf.length > MAX_DECODED_BYTES) return { ok: false, issue: `decoded storyboard is larger than ${MAX_DECODED_BYTES} bytes` };
  try {
    return { ok: true, value: JSON.parse(buf.toString("utf8")) };
  } catch {
    return { ok: false, issue: "storyboard_b64 does not decode to valid JSON" };
  }
}

export function totalSeconds(storyboard) {
  return storyboard.scenes.reduce((n, s) => n + s.seconds, 0);
}

/**
 * Rough runner-minute estimate. Not measured on a runner: it is a planning figure.
 * Each job is billed rounded up to whole minutes, so we round per job.
 */
export function estimateRun(storyboard, { fps = 15 } = {}) {
  const scenes = storyboard.scenes.length;
  const seconds = totalSeconds(storyboard);
  const planMinutes = Math.ceil(2 + scenes * 0.3); // setup + Playwright/Chromium install + one still per scene
  const renderMinutes = storyboard.scenes.map((s) => Math.ceil(2.5 + (s.seconds * fps * 0.15) / 60 + 0.3)); // setup + frames + encode
  const assembleMinutes = Math.ceil(2 + seconds / 30); // ffmpeg install + concat + mux + GIF
  const total = planMinutes + renderMinutes.reduce((a, b) => a + b, 0) + assembleMinutes;
  return { scenes, seconds, planMinutes, renderMinutes, assembleMinutes, totalMinutes: total };
}
