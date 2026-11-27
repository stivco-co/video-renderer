#!/usr/bin/env node
// Uploads one rendered file (mp4, gif or png) to the public Supabase Storage bucket `agent-videos`.
//
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/video/upload-to-supabase.mjs --file out/explainer.mp4 --dest 123456/explainer.mp4
//
// Env: SUPABASE_URL (default https://rxjlvavjlhkuoqxsrbbc.supabase.co), SUPABASE_SERVICE_ROLE_KEY (required, never logged).
// Prints the public URL; when $GITHUB_OUTPUT is set, also appends `public_url=<url>` to it.
// Node 22, no dependencies. Exits non-zero with a clear message on any failure. Never overwrites (x-upsert: false).
import { readFile, appendFile } from "node:fs/promises";
import { extname } from "node:path";

const BUCKET = "agent-videos";
const DEFAULT_URL = "https://rxjlvavjlhkuoqxsrbbc.supabase.co";
const CONTENT_TYPES = { ".mp4": "video/mp4", ".gif": "image/gif", ".png": "image/png" };
const DEST_RE = /^[A-Za-z0-9/_.-]+$/;

function fail(message) {
  console.error(`upload-to-supabase: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--file" || a === "--dest") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) fail(`${a} needs a value`);
      out[a.slice(2)] = v;
    } else {
      fail(`unknown argument "${a}". Usage: --file <path> --dest <objectPath>`);
    }
  }
  return out;
}

/** Returns an error message, or null when the object path is acceptable. */
export function checkDest(dest) {
  if (!dest) return "--dest is required";
  if (!DEST_RE.test(dest)) return "--dest may only contain A-Z a-z 0-9 / _ . -";
  if (dest.includes("..")) return "--dest must not contain '..'";
  if (dest.startsWith("/") || dest.endsWith("/") || dest.includes("//")) return "--dest must be a relative path with no empty segments";
  return null;
}

async function main() {
  const { file, dest } = parseArgs(process.argv.slice(2));
  if (!file) fail("--file is required");
  const destError = checkDest(dest);
  if (destError) fail(destError);

  const contentType = CONTENT_TYPES[extname(file).toLowerCase()];
  if (!contentType) fail(`unsupported file type "${extname(file)}" (allowed: ${Object.keys(CONTENT_TYPES).join(", ")})`);

  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!key) fail("SUPABASE_SERVICE_ROLE_KEY is not set");

  const base = (process.env.SUPABASE_URL || DEFAULT_URL).trim().replace(/\/+$/, "");
  let baseUrl;
  try {
    baseUrl = new URL(base);
  } catch {
    fail("SUPABASE_URL is not a valid URL");
  }
  if (baseUrl.protocol !== "https:") fail("SUPABASE_URL must use https");

  let body;
  try {
    body = await readFile(file);
  } catch (err) {
    fail(`cannot read --file "${file}": ${err.code ?? err.message}`);
  }
  if (body.length === 0) fail(`--file "${file}" is empty`);

  const objectPath = dest.split("/").map(encodeURIComponent).join("/");
  let res;
  try {
    res = await fetch(`${base}/storage/v1/object/${BUCKET}/${objectPath}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        apikey: key,
        "Content-Type": contentType,
        "x-upsert": "false",
      },
      body,
    });
  } catch (err) {
    fail(`network error: ${err.message}`);
  }
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).slice(0, 500);
    const hint = res.status === 409 ? " (object already exists; uploads never overwrite, pick another --dest)" : "";
    fail(`upload failed with HTTP ${res.status}${hint}${text ? `: ${text.replaceAll(key, "***")}` : ""}`);
  }

  const publicUrl = `${base}/storage/v1/object/public/${BUCKET}/${objectPath}`;
  console.log(publicUrl);
  if (process.env.GITHUB_OUTPUT) {
    try {
      await appendFile(process.env.GITHUB_OUTPUT, `public_url=${publicUrl}\n`);
    } catch (err) {
      fail(`uploaded, but could not write GITHUB_OUTPUT: ${err.message}`);
    }
  }
}

await main();
