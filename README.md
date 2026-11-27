# video-renderer

Renders short captioned videos for [Amadezing](https://amadezing.com). A storyboard (JSON, sent as a workflow input) becomes an MP4 with [HyperFrames](https://github.com/heygen-com/hyperframes) and ffmpeg, with a synthesized music bed. The files are uploaded to Supabase Storage and the finished video is attached to its Amadezing review request.

This repo is public only so GitHub Actions minutes are free. It holds no secrets: the Supabase key and the callback secret are repository secrets, and the workflow only runs on `workflow_dispatch` by repository collaborators. The storyboard is treated as data and is never placed in a shell command.

## Run by hand

```sh
gh workflow run video-render-hyperframes.yml -f storyboard_b64="$(base64 < storyboard.json | tr -d '\n')" -f confirm=RENDER -f preset=clean
```

## Setup

Repository secrets: `SUPABASE_SERVICE_ROLE_KEY` (upload to the `agent-videos` bucket) and `VIDEO_RENDER_SECRET` (shared with Amadezing's `/api/agent/video/complete`). Optional repository variable `AMADEZING_ORIGIN` (default `https://amadezing.com`).

## Local render

```sh
node scripts/video/render-hyperframes.mjs --storyboard sb.json --out out/ --preset clean   # needs Node 22, ffmpeg, python3
```

Presets: `clean`, `bold`, `calm`. The code is mirrored from `stivco-co/amadezing` (`scripts/video`).
