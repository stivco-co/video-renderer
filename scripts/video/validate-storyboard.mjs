#!/usr/bin/env node
// Used by the "plan" job of the video-render workflow (scripts/video/workflow/video-render.yml).
//
//   node scripts/video/validate-storyboard.mjs --env STORYBOARD_B64 --out storyboard.json
//   node scripts/video/validate-storyboard.mjs --file storyboard.json --out storyboard.json
//
// Reads the storyboard from an environment variable (base64) or a file, validates its shape, prints the
// estimate, writes a normalised copy (known fields only) to --out and, when GITHUB_OUTPUT is set, writes
// numeric outputs (scene_indexes, scene_count, total_seconds). The storyboard is data: it is never put in a
// shell command, and nothing from its text is echoed to the log except through safeLog().
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decodeStoryboardB64, estimateRun, validateStoryboardShape } from "./lib/storyboard.mjs";

/** Makes text safe to print in a GitHub Actions log: no workflow commands, no control characters. */
export function safeLog(text) {
  return String(text).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/::/g, ": :");
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) args[a.slice(2)] = argv[++i];
  }
  return args;
}

function fail(lines) {
  for (const l of lines) console.error(`::error::${safeLog(l)}`);
  process.exit(1);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.out || (!args.env && !args.file)) {
    fail(["usage: validate-storyboard.mjs (--env NAME | --file PATH) --out PATH"]);
  }

  let raw;
  if (args.env) {
    const b64 = process.env[args.env];
    const dec = decodeStoryboardB64(b64);
    if (!dec.ok) fail([dec.issue]);
    raw = dec.value;
  } else {
    try {
      raw = JSON.parse(readFileSync(args.file, "utf8"));
    } catch {
      fail([`${args.file} is not valid JSON`]);
    }
  }

  const result = validateStoryboardShape(raw);
  if (!result.ok) fail(["Storyboard rejected:", ...result.issues.map((i) => `- ${i}`)]);
  const sb = result.storyboard;
  writeFileSync(args.out, JSON.stringify(sb, null, 2) + "\n");

  const est = estimateRun(sb);
  console.log(`Storyboard OK: site=${sb.site} mode=${sb.mode}`);
  console.log(`Scenes x seconds: ${sb.scenes.map((s) => s.seconds).join(" + ")} = ${est.seconds}s over ${est.scenes} scenes`);
  console.log(
    `Estimated runner minutes (rough, not measured; billed per job rounded up): plan ~${est.planMinutes}, ` +
      `render ~${est.renderMinutes.reduce((a, b) => a + b, 0)} (${est.renderMinutes.join("+")} in parallel), ` +
      `assemble ~${est.assembleMinutes}; total ~${est.totalMinutes}`,
  );
  console.log("Cost: GitHub Actions minutes only. No model call, no paid service, no secrets.");

  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `scene_indexes=${JSON.stringify(sb.scenes.map((s) => s.index))}\n` +
        `scene_count=${est.scenes}\ntotal_seconds=${est.seconds}\nsite=${sb.site}\n`,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
