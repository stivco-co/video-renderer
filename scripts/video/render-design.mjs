// Renders an Amadezing design (layers + motion) to MP4. It opens the design's frame page, steps the timeline
// frame by frame (window.__setTime), screenshots each frame into ffmpeg, mixes music.py under the picture and
// writes the same files as the other renderers: explainer.mp4, explainer-preview.gif, explainer-stills.png.
//
//   node scripts/video/render-design.mjs --url "https://amadezing.com/render/video/<id>?k=<token>" --out out/ [--no-music]
//
// Needs Node 22, ffmpeg, python3 and Playwright (PLAYWRIGHT_MODULE_DIR or an installed `playwright`). No secrets:
// the page URL carries a short-lived signed token for that one design.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const MAX_SECONDS = 120;
export const MAX_SIDE = 4096;
export const MAX_FPS = 30;

/** Only amadezing.com (https) unless ALLOW_LOCAL_RENDER_URL=1 (tests). The token in the URL is a credential. */
export function checkRenderUrl(raw, env = process.env) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, message: "url is not a valid URL" };
  }
  if (env.ALLOW_LOCAL_RENDER_URL === "1" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) return { ok: true, url: u };
  if (u.protocol !== "https:") return { ok: false, message: "url must use https" };
  if (u.username || u.password || u.port) return { ok: false, message: "url must not contain credentials or a port" };
  if (!(u.hostname === "amadezing.com" || u.hostname.endsWith(".amadezing.com"))) return { ok: false, message: "url host is not allowed" };
  if (!/^\/render\/video\/[0-9a-f-]{36}$/i.test(u.pathname)) return { ok: false, message: "url path must be /render/video/<design id>" };
  return { ok: true, url: u };
}

export function planFrames(meta) {
  const fps = Math.min(MAX_FPS, Math.max(1, Math.round(meta.fps || 30)));
  const durationMs = Number(meta.durationMs);
  if (!Number.isFinite(durationMs) || durationMs < 500 || durationMs > MAX_SECONDS * 1000) return { ok: false, message: `duration must be 0.5..${MAX_SECONDS}s` };
  const even = (n) => Math.round(n / 2) * 2;
  const width = even(meta.width);
  const height = even(meta.height);
  if (!(width >= 16 && height >= 16 && width <= MAX_SIDE && height <= MAX_SIDE)) return { ok: false, message: "canvas size is out of range" };
  return { ok: true, fps, durationMs, width, height, frames: Math.ceil((durationMs / 1000) * fps) };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--no-music") args.noMusic = true;
    else if (a.startsWith("--")) args[a.slice(2)] = argv[++i];
  }
  return args;
}

function run(cmd, args, label) {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.status !== 0) return { ok: false, message: `${label} failed: ${(r.stderr || r.stdout || String(r.error)).slice(-800)}` };
  return { ok: true, stdout: r.stdout };
}

function die(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

async function loadPlaywright() {
  const dir = process.env.PLAYWRIGHT_MODULE_DIR;
  if (dir) return createRequire(path.join(dir, "x.js"))("playwright");
  for (const name of ["playwright", "playwright-core"]) {
    try {
      const m = await import(name);
      return m.default ?? m;
    } catch {
      /* try the next package */
    }
  }
  throw new Error("Playwright is not installed (set PLAYWRIGHT_MODULE_DIR or install playwright)");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.url || !args.out) die("usage: render-design.mjs --url FRAME_PAGE_URL --out DIR [--no-music]");
  const checked = checkRenderUrl(args.url);
  if (!checked.ok) die(checked.message);
  const out = path.resolve(args.out);
  mkdirSync(out, { recursive: true });

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const silent = path.join(out, "silent.mp4");
  let plan;
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    const res = await page.goto(checked.url.toString(), { waitUntil: "load", timeout: 60_000 });
    if (!res || !res.ok()) die(`The frame page answered ${res ? res.status() : "nothing"}. The token may have expired.`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60_000 });
    const meta = await page.evaluate(() => window.__meta);
    plan = planFrames(meta);
    if (!plan.ok) die(plan.message);
    await page.setViewportSize({ width: plan.width, height: plan.height });
    await page.evaluate((ms) => window.__setTime(ms), 0);

    const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(plan.fps), "-c:v", "mjpeg", "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", silent], { stdio: ["pipe", "inherit", "inherit"] });
    const done = new Promise((resolve) => ff.on("close", resolve));
    ff.stdin.on("error", () => {});
    for (let i = 0; i < plan.frames; i++) {
      await page.evaluate((ms) => window.__setTime(ms), (i * 1000) / plan.fps);
      const jpg = await page.screenshot({ type: "jpeg", quality: 92 });
      if (!ff.stdin.write(jpg)) await new Promise((r) => ff.stdin.once("drain", r));
    }
    ff.stdin.end();
    if ((await done) !== 0) die("ffmpeg could not encode the frames");
  } finally {
    await browser.close();
  }

  const finalVideo = path.join(out, "explainer.mp4");
  const seconds = plan.durationMs / 1000;
  let withMusic = false;
  if (!args.noMusic) {
    const wav = path.join(out, "music.wav");
    const gen = run("python3", [path.join(here, "music.py"), "--seconds", String(seconds), "--out", wav], "music.py");
    if (gen.ok) {
      const mux = run("ffmpeg", ["-y", "-loglevel", "error", "-i", silent, "-i", wav, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "-shortest", finalVideo], "ffmpeg mux");
      withMusic = mux.ok;
      if (!mux.ok) console.log(`::notice::${mux.message} Shipping a silent video.`);
    } else console.log(`::notice::${gen.message} Shipping a silent video.`);
  }
  if (!withMusic) copyFileSync(silent, finalVideo);

  const probe = run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", finalVideo], "ffprobe");
  if (!probe.ok) die(probe.message);
  const info = JSON.parse(probe.stdout);
  const v = info.streams.find((s) => s.codec_type === "video");
  if (v.width !== plan.width || v.height !== plan.height || Math.abs(Number(info.format.duration) - seconds) > 1.5) {
    die(`Rendered file does not match the design (${v.width}x${v.height}, ${info.format.duration}s, wanted ${plan.width}x${plan.height}, ${seconds}s)`);
  }

  const picks = [0.1, 0.35, 0.6, 0.85].map((f) => (seconds * f).toFixed(2));
  const sheet = run("ffmpeg", ["-y", "-loglevel", "error", ...picks.flatMap((t) => ["-ss", t, "-i", finalVideo]), "-filter_complex", `${picks.map((_, i) => `[${i}:v]scale=270:-1[v${i}]`).join(";")};${picks.map((_, i) => `[v${i}]`).join("")}hstack=inputs=${picks.length}`, "-frames:v", "1", path.join(out, "explainer-stills.png")], "contact sheet");
  if (!sheet.ok) console.log(`::notice::${sheet.message}`);
  const gif = path.join(out, "explainer-preview.gif");
  for (const [fps, width] of [[8, 360], [6, 320], [5, 270]]) {
    const g = run("ffmpeg", ["-y", "-loglevel", "error", "-i", finalVideo, "-vf", `fps=${fps},scale=${width}:-1:flags=lanczos`, "-t", "20", "-loop", "0", gif], "gif");
    if (g.ok && statSync(gif).size < 2 * 1024 * 1024) break;
  }
  console.log(`explainer.mp4: ${statSync(finalVideo).size} bytes, ${seconds}s, ${plan.frames} frames, ${withMusic ? "with music" : "silent"}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
