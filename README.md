# Fellow Case Conference

**Live: <https://alihy8.github.io/casebook/>**

## Run it

```bash
npm ci               # in a fresh clone
npm run dev          # http://localhost:5173
npm run build        # -> dist/ (static; serve over HTTP, hash routing)
npm run preview      # serve dist/
npm run typecheck
```

Optional — rebuild the content from the source deck (needs the `.pptx`; the extracted
`public/content.json` + `public/media/` are committed, so a clone runs without it):

```bash
npm run extract      # deck -> public/content.json + public/media + public/brand
                     # overridable:  DECK=~/somewhere/AliFellow.pptx npm run extract
```

The site needs an HTTP server — `file://` won't work.

## Lectures

Recorded lectures built from a video + slides live under `public/lectures/<slug>/` and are
browsable at `#/lectures`, `#/lectures/<slug>` and `#/lectures/<slug>/<n>` (deep-linked
slide, 1-based).

Rebuild a lecture (needs `tools/lecture.py` and ffmpeg/tesseract/whisper as available):

```bash
npm run lecture -- <video> --slug skull-base \
  --title "Skull Base" --speaker "Name" --course "Neuroradiology" \
  --source-name Radiopaedia --source-url https://radiopaedia.org --license CC-BY-NC-SA
```

Flags: `--slug`, `--title`, `--speaker`, `--course`, `--source-name`, `--source-url`,
`--license`, `--prompt`, `--crop`, `--cut`, `--min-seg`, `--width`, `--quality`, `--redo`.
The intermediate cache lives in `~/Videos/work/<slug>` (re-run reuses it unless `--redo`);
the outputs are `public/lectures/<slug>/slides/*.webp` (WebP at 1280px wide) and
`public/lectures/<slug>/lecture.json`, both meant to be committed. A top-level
`public/lectures/index.json` lists the lectures.

The lecture page shows redesigned study slides rendered in HTML/CSS by default (generated from the lecture metadata and notes, plus a final References slide); the original video frames remain available via the **Original frames** toggle. The choice is remembered in `localStorage` (`lecture-view`).

The pipeline also encodes a slide-area-only web video (`public/lectures/<slug>/video.mp4`, 960 px, ~35 MB per 40 min; skip with `--no-video`, tune with `--video-crf`). The lecture page's **Watch this section** plays it from the current slide and follows along.
