// Renders a validated storyboard with HyperFrames, mixes music.py under it and writes the same three files
// the Playwright pipeline writes (explainer.mp4, explainer-preview.gif, explainer-stills.png).
//
//   node scripts/video/render-hyperframes.mjs --storyboard sb.json --out out/ [--preset clean|bold|calm] [--quality draft|looks|delivery] [--no-music]
//
// Needs Node 22, ffmpeg, python3 and network (npx hyperframes, the GSAP CDN script). No secrets.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HYPERFRAMES_VERSION, PRESET_NAMES, buildHyperframesHtml } from "./lib/hyperframes.mjs";
import { totalSeconds, validateStoryboardShape } from "./lib/storyboard.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--no-music") args.noMusic = true;
    else if (a.startsWith("--")) args[a.slice(2)] = argv[++i];
  }
  return args;
}

function run(cmd, args, label, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  if (r.status !== 0) return { ok: false, message: `${label} failed: ${(r.stderr || r.stdout || String(r.error)).slice(-800)}` };
  return { ok: true, stdout: r.stdout };
}

function die(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.storyboard || !args.out) die("usage: render-hyperframes.mjs --storyboard sb.json --out DIR [--preset NAME] [--quality Q] [--no-music]");
  const preset = args.preset ?? "clean";
  if (!PRESET_NAMES.includes(preset)) die(`preset must be one of ${PRESET_NAMES.join(", ")}`);
  const quality = args.quality ?? "looks";
  if (!["draft", "looks", "delivery"].includes(quality)) die("quality must be draft, looks or delivery");

  const checked = validateStoryboardShape(JSON.parse(readFileSync(args.storyboard, "utf8")));
  if (!checked.ok) die(`Invalid storyboard: ${checked.issues.join("; ")}`);
  const sb = checked.storyboard;
  const seconds = totalSeconds(sb);

  const out = path.resolve(args.out);
  const project = path.join(out, "project");
  mkdirSync(project, { recursive: true });
  writeFileSync(path.join(project, "index.html"), buildHyperframesHtml(sb, preset));

  const cli = ["--yes", `hyperframes@${HYPERFRAMES_VERSION}`];
  const lint = run("npx", [...cli, "lint"], "hyperframes lint", { cwd: project });
  if (!lint.ok) die(lint.message);
  const silent = path.join(project, "silent.mp4");
  const render = run("npx", [...cli, "render", "--quality", quality, "-o", silent], "hyperframes render", { cwd: project });
  if (!render.ok) die(render.message);

  const finalVideo = path.join(out, "explainer.mp4");
  let withMusic = false;
  if (!args.noMusic) {
    const wav = path.join(project, "music.wav");
    const gen = run("python3", [path.join(here, "music.py"), "--seconds", String(seconds), "--out", wav], "music.py");
    if (gen.ok) {
      const mux = run("ffmpeg", ["-y", "-loglevel", "error", "-i", silent, "-i", wav, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "-shortest", finalVideo], "ffmpeg mux");
      withMusic = mux.ok;
      if (!mux.ok) console.log(`::notice::${mux.message} Shipping a silent video.`);
    } else console.log(`::notice::${gen.message} Shipping a silent video.`);
  }
  if (!withMusic) copyFileSync(silent, finalVideo);

  const probe = run("ffprobe", ["-v", "error", "-show_entries", "stream=width,height:format=duration", "-of", "json", finalVideo], "ffprobe");
  if (!probe.ok) die(probe.message);
  const info = JSON.parse(probe.stdout);
  const v = info.streams.find((s) => s.width);
  if (v.width !== 1080 || v.height !== 1920 || Math.abs(Number(info.format.duration) - seconds) > 1.5) {
    die(`Rendered file does not match the storyboard (${v.width}x${v.height}, ${info.format.duration}s, wanted 1080x1920, ${seconds}s)`);
  }

  const stills = path.join(out, "explainer-stills.png");
  const picks = sb.scenes.map((s, i) => sb.scenes.slice(0, i).reduce((t, x) => t + x.seconds, 0) + s.seconds / 2);
  const inputs = picks.flatMap((t) => ["-ss", String(t), "-i", finalVideo]);
  const sheet = run("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", `${picks.map((_, i) => `[${i}:v]scale=270:-1[v${i}]`).join(";")};${picks.map((_, i) => `[v${i}]`).join("")}hstack=inputs=${picks.length}`, "-frames:v", "1", stills], "contact sheet");
  if (!sheet.ok) console.log(`::notice::${sheet.message}`);
  const gif = path.join(out, "explainer-preview.gif");
  for (const [fps, width] of [[8, 360], [6, 320], [5, 270]]) {
    const g = run("ffmpeg", ["-y", "-loglevel", "error", "-i", finalVideo, "-vf", `fps=${fps},scale=${width}:-1:flags=lanczos`, "-t", "20", "-loop", "0", gif], "gif");
    if (g.ok && statSync(gif).size < 2 * 1024 * 1024) break;
  }
  console.log(`explainer.mp4: ${statSync(finalVideo).size} bytes, ${seconds}s, ${withMusic ? "with music" : "silent"}, preset ${preset}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
