# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = [
#   "numpy",
#   "pillow",
#   "faster-whisper",
#   "nvidia-cublas-cu12",
#   "nvidia-cudnn-cu12==9.*",
# ]
# ///
"""Turn a lecture video into slide images + lecture.json (+ index.json upsert)."""

from __future__ import annotations

import argparse
import ctypes
import glob
import json
import math
import os
import re
import subprocess
import sys
import time
import wave
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def run(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, **kw)


def even(n: float) -> int:
    n = int(round(n))
    return max(2, n - (n % 2))


def ffprobe_duration(video: Path) -> float:
    p = run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=nw=1:nk=1",
            str(video),
        ],
        text=True,
    )
    return float(p.stdout.strip())


def ffprobe_dims(video: Path) -> tuple[int, int]:
    p = run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height",
            "-of",
            "csv=p=0:s=x",
            str(video),
        ],
        text=True,
    )
    w, h = p.stdout.strip().split("x")[:2]
    return int(w), int(h)


def parse_crop(s: str) -> tuple[int, int, int, int]:
    parts = [int(x) for x in s.split(":")]
    if len(parts) != 4:
        raise SystemExit(f"bad --crop {s!r}, need x:y:w:h")
    return parts[0], parts[1], parts[2], parts[3]


def detect_crop(video: Path, dur: float, full_w: int, full_h: int) -> tuple[int, int, int, int]:
    """Detect slide rectangle from per-frame luminance profiles."""
    sw = 480
    sh = even(sw * full_h / full_w)
    n_samples = 30
    times = np.linspace(0.3, max(0.4, dur - 0.5), n_samples)
    lefts, rights, tops, bottoms = [], [], [], []
    for t in times:
        p = run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-ss",
                f"{t:.3f}",
                "-i",
                str(video),
                "-frames:v",
                "1",
                "-vf",
                f"scale={sw}:{sh},format=gray",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "gray",
                "-",
            ]
        )
        if p.returncode != 0 or len(p.stdout) != sw * sh:
            continue
        arr = np.frombuffer(p.stdout, dtype=np.uint8).reshape(sh, sw).astype(np.float32)
        col = arr.mean(axis=0)
        row = arr.mean(axis=1)
        # left: strongest positive step in left 30%
        lim = int(sw * 0.3) - 1
        i = int(np.argmax(col[1 : lim + 1] - col[:lim]))
        lefts.append((i + 1) * full_w / sw)
        # right: strongest negative step in right half
        start = int(sw * 0.5)
        grad = col[start : sw - 1] - col[start + 1 : sw]
        i = start + int(np.argmax(grad))
        rights.append((i + 1) * full_w / sw)
        # top: strongest positive step in top 30%
        lim = int(sh * 0.3) - 1
        i = int(np.argmax(row[1 : lim + 1] - row[:lim]))
        tops.append((i + 1) * full_h / sh)
        # bottom: strongest negative step in bottom half
        start = int(sh * 0.5)
        grad = row[start : sh - 1] - row[start + 1 : sh]
        i = start + int(np.argmax(grad))
        bottoms.append((i + 1) * full_h / sh)

    if not lefts:
        return 0, 0, full_w, full_h

    def med(vals):
        return float(np.median(vals))

    x0 = int(round(med(lefts)))
    x1 = int(round(med(rights)))
    y0 = int(round(med(tops)))
    y1 = int(round(med(bottoms)))
    # inset 2 px
    x0 += 2
    y0 += 2
    x1 -= 2
    y1 -= 2
    x0 = max(0, x0)
    y0 = max(0, y0)
    x1 = min(full_w, x1)
    y1 = min(full_h, y1)
    w = x1 - x0
    h = y1 - y0
    # make even
    w -= w % 2
    h -= h % 2
    area_ok = (w > 0 and h > 0) and (w * h >= 0.4 * full_w * full_h)
    sane = (0.2 * full_w <= w <= full_w) and (0.2 * full_h <= h <= full_h)
    if not (area_ok and sane):
        log(f"crop detection degenerate ({x0},{y0},{w},{h}), using full frame")
        return 0, 0, full_w, full_h
    return x0, y0, w, h


def make_tiny(video: Path, crop: tuple[int, int, int, int], tiny_path: Path) -> tuple[int, int]:
    x, y, w, h = crop
    tw = 160
    th = even(tw * h / w)
    vf = f"fps=2,crop={w}:{h}:{x}:{y},scale={tw}:{th},format=gray"
    p = run(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-i",
            str(video),
            "-vf",
            vf,
            "-f",
            "rawvideo",
            "-pix_fmt",
            "gray",
            str(tiny_path),
        ]
    )
    if p.returncode != 0:
        raise SystemExit(f"ffmpeg tiny failed: {p.stderr.decode()[-2000:]}")
    return tw, th


def load_tiny(tiny_path: Path, tw: int, th: int) -> np.ndarray:
    data = np.fromfile(tiny_path, dtype=np.uint8)
    frame_size = tw * th
    n = len(data) // frame_size
    return data[: n * frame_size].reshape(n, th, tw)


def segment_slides(
    frames: np.ndarray, duration: float, cut: float, min_seg: float
) -> list[dict]:
    n = frames.shape[0]
    if n == 0:
        return []
    diffs = np.zeros(n, dtype=np.float64)
    f = frames.reshape(n, -1)
    for i in range(1, n):
        diffs[i] = np.mean(
            np.abs(f[i].astype(np.int16) - f[i - 1].astype(np.int16))
        )

    cuts = [i for i in range(1, n) if diffs[i] > cut]
    bounds = [0] + cuts + [n]
    raw = []  # (start_idx, end_idx inclusive)
    for a, b in zip(bounds[:-1], bounds[1:], strict=True):
        raw.append((a, b - 1))

    # drop short segments (dissolves, intro fades)
    kept = []
    for a, b in raw:
        length = (b - a + 1) / 2.0
        if length >= min_seg:
            kept.append([a, b])

    # merge adjacent surviving segments with near-identical last frames
    def rep_diff(seg1, seg2):
        return float(
            np.mean(
                np.abs(
                    f[seg1[1]].astype(np.int16) - f[seg2[1]].astype(np.int16)
                )
            )
        )

    merged = []
    for seg in kept:
        if merged and rep_diff(merged[-1], seg) < 2.0:
            merged[-1][1] = seg[1]
        else:
            merged.append(seg)

    slides = []
    for a, b in merged:
        start_t = a / 2.0
        end_t = b / 2.0
        t = end_t - 0.5
        t = max(start_t, min(end_t, t))
        slides.append({"start": start_t, "end": end_t, "t": t, "rep": b})
    return slides


def extract_slide(
    video: Path,
    crop: tuple[int, int, int, int],
    t: float,
    target_w: int,
    out_path: Path,
    quality: int,
) -> None:
    x, y, w, h = crop
    tw = min(target_w, w)
    th = even(tw * h / w)
    vf = f"crop={w}:{h}:{x}:{y},scale={tw}:{th}"
    p = run(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-ss",
            f"{t:.3f}",
            "-i",
            str(video),
            "-frames:v",
            "1",
            "-vf",
            vf,
            "-c:v",
            "png",
            "-f",
            "image2pipe",
            "-",
        ]
    )
    if p.returncode != 0 or not p.stdout:
        raise RuntimeError(f"ffmpeg extract t={t} failed: {p.stderr.decode()[-500:]}")
    img = Image.open(BytesIO(p.stdout)).convert("RGB")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, "WEBP", quality=quality, method=6)


def preload_cuda_libs() -> bool:
    """Preload libcublas/libcudnn from nvidia pip packages with RTLD_GLOBAL."""
    import importlib.util

    roots = []
    spec = importlib.util.find_spec("nvidia")
    if spec is not None:
        if spec.submodule_search_locations:
            roots.extend(list(spec.submodule_search_locations))
        elif spec.origin:
            roots.append(os.path.dirname(spec.origin))
    for p in sys.path:
        cand = os.path.join(p, "nvidia")
        if os.path.isdir(cand) and cand not in roots:
            roots.append(cand)
    loaded = 0
    pats = [
        ("cublas", "libcublasLt.so*"),
        ("cublas", "libcublas.so*"),
        ("cudnn", "libcudnn*.so*"),
    ]
    for root in roots:
        for sub, pat in pats:
            libdir = os.path.join(root, sub, "lib")
            if not os.path.isdir(libdir):
                continue
            for path in sorted(glob.glob(os.path.join(libdir, pat))):
                try:
                    ctypes.CDLL(path, mode=ctypes.RTLD_GLOBAL)
                    loaded += 1
                    log(f"preloaded {os.path.basename(path)}")
                except OSError as e:
                    log(f"preload failed {os.path.basename(path)}: {e}")
    return loaded > 0


def transcribe(video: Path, work: Path, prompt: str, model_name: str, cpu_model: str, redo: bool) -> list[dict]:
    wav_path = work / "audio.wav"
    transcript_path = work / "transcript.json"

    if not transcript_path.exists() or redo:
        if not wav_path.exists() or redo:
            p = run(
                [
                    "ffmpeg",
                    "-nostdin",
                    "-v",
                    "error",
                    "-y",
                    "-i",
                    str(video),
                    "-vn",
                    "-ac",
                    "1",
                    "-ar",
                    "16000",
                    "-c:a",
                    "pcm_s16le",
                    str(wav_path),
                ]
            )
            if p.returncode != 0:
                raise SystemExit(f"ffmpeg audio failed: {p.stderr.decode()[-2000:]}")

        with wave.open(str(wav_path), "rb") as wf:
            raw = wf.readframes(wf.getnframes())
        audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        log(f"audio decoded: {len(audio)/16000:.1f}s, {audio.shape}")

        preload_cuda_libs()
        from faster_whisper import WhisperModel

        kwargs = {
            "language": "en",
            "vad_filter": True,
            "beam_size": 1,
            "initial_prompt": prompt,
        }
        segments_out = None
        used = None
        t0 = time.time()
        try:
            model = WhisperModel(model_name, device="cuda", compute_type="float16")
            seg_iter, info = model.transcribe(audio, **kwargs)
            out = []
            for s in seg_iter:
                out.append(
                    {"start": float(s.start), "end": float(s.end), "text": s.text.strip()}
                )
            segments_out = out
            used = f"cuda/{model_name}"
        except Exception as e:
            log(f"cuda transcription failed ({type(e).__name__}: {e}); falling back to cpu/{cpu_model}")
            try:
                model = WhisperModel(cpu_model, device="cpu", compute_type="int8")
                seg_iter, info = model.transcribe(audio, **kwargs)
                out = []
                for s in seg_iter:
                    out.append(
                        {"start": float(s.start), "end": float(s.end), "text": s.text.strip()}
                    )
                segments_out = out
                used = f"cpu/{cpu_model}"
            except Exception as e2:
                raise SystemExit(f"whisper failed on cuda and cpu: {e2}") from e2
        log(f"transcribed with {used}: {len(segments_out)} segments in {time.time()-t0:.1f}s")
        transcript_path.write_text(
            json.dumps({"segments": segments_out}, ensure_ascii=False, indent=2)
        )
    try:
        data = json.loads(transcript_path.read_text())
    except Exception as e:
        raise SystemExit(f"bad transcript cache {transcript_path}: {e}") from e
    segs = data["segments"] if isinstance(data, dict) else data
    return segs


def ocr_image(img_path: Path, cache_path: Path, redo: bool) -> str:
    if cache_path.exists() and not redo:
        return cache_path.read_text()
    p = run(
        ["tesseract", str(img_path), "stdout", "-l", "eng", "--psm", "6"],
        text=True,
    )
    text = p.stdout or ""
    lines = [ln.strip() for ln in text.splitlines()]
    cleaned = "\n".join(ln for ln in lines if ln)
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(cleaned)
    return cleaned


def pick_title(ocr: str) -> str:
    for line in ocr.splitlines():
        s = line.strip()
        if len(re.findall(r"[A-Za-z]", s)) >= 3:
            return s
    return ""


def reduce_aspect(w: int, h: int) -> str:
    g = math.gcd(w, h) or 1
    return f"{w // g}:{h // g}"



def slide_metrics(img_a: Path, img_b: Path) -> tuple[float, float, float]:
    """Return (edge_overlap, same_fraction, mean_abs_diff) for two slides."""
    a = np.asarray(
        Image.open(img_a).convert("L").resize((160, 120)), dtype=np.float32
    )
    b = np.asarray(
        Image.open(img_b).convert("L").resize((160, 120)), dtype=np.float32
    )
    diff = np.abs(a - b)
    same = float((diff < 3).mean())
    mean = float(diff.mean())

    def edges(x):
        gx = np.abs(np.diff(x, axis=1, prepend=x[:, :1]))
        gy = np.abs(np.diff(x, axis=0, prepend=x[:1, :]))
        return (gx + gy) > 25

    ea, eb = edges(a), edges(b)
    ca, cb = int(ea.sum()), int(eb.sum())
    inter = int((ea & eb).sum())
    denom = max(1, min(ca, cb))
    return inter / denom, same, mean


def ascii_tokens(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", text.lower()))


def ocr_containment(a: str, b: str) -> float:
    ta, tb = ascii_tokens(a), ascii_tokens(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / min(len(ta), len(tb))


def is_build_pair(a: dict, b: dict) -> bool:
    """True when b is a build (overlay state) of slide a, not a new slide."""
    edge, same, _mean = slide_metrics(a["_img"], b["_img"])
    if edge >= 0.80 and same >= 0.50:
        return True
    return edge >= 0.70 and same >= 0.50 and ocr_containment(a["ocr"], b["ocr"]) >= 0.50


def merge_builds(segments: list[dict], out_dir: Path) -> tuple[list[dict], list[tuple[int, ...]]]:
    for s in segments:
        s["_img"] = out_dir / s["image"]
    groups: list[list[dict]] = []
    for s in segments:
        if groups and is_build_pair(groups[-1][-1], s):
            groups[-1].append(s)
        else:
            groups.append([s])
    merged = []
    merged_groups = []
    for g in groups:
        first, last = g[0], g[-1]
        merged.append(
            {
                "start": first["start"],
                "end": last["end"],
                "t": last["t"],
                "rep": last["rep"],
                "ocr": last.get("ocr", ""),
                "title": pick_title(last.get("ocr", "")),
            }
        )
        if len(g) > 1:
            merged_groups.append(tuple(x["n"] for x in g))
    return merged, merged_groups


def make_contact_sheet(slides: list[dict], out_dir: Path, contact_path: Path) -> None:
    cols = 8
    thumb_w = 160
    pad = 8
    label_h = 18
    if not slides:
        return
    first = Image.open(out_dir / slides[0]["image"])
    ratio = first.height / first.width
    thumb_h = int(round(thumb_w * ratio))
    rows = (len(slides) + cols - 1) // cols
    cell_w = thumb_w + pad
    cell_h = thumb_h + label_h + pad
    sheet = Image.new("RGB", (cols * cell_w + pad, rows * cell_h + pad), (18, 18, 18))
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype(
            "/usr/share/fonts/TTF/DejaVuSans.ttf", 13
        )
    except Exception:
        font = ImageFont.load_default()
    for idx, s in enumerate(slides):
        r, c = divmod(idx, cols)
        x = pad + c * cell_w
        y = pad + r * cell_h
        img = Image.open(out_dir / s["image"]).convert("RGB")
        th_img = img.resize((thumb_w, thumb_h), Image.Resampling.LANCZOS)
        sheet.paste(th_img, (x, y + label_h))
        label = f"{s['n']:03d}  {s['start']:.1f}s"
        draw.text((x + 2, y + 1), label, fill=(255, 230, 120), font=font)
    contact_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(contact_path, "JPEG", quality=85)


def upsert_index(out_root: Path, entry: dict) -> None:
    idx_path = out_root / "index.json"
    if idx_path.exists():
        try:
            data = json.loads(idx_path.read_text())
        except Exception as e:
            log(f"index.json unreadable ({e}), starting fresh")
            data = {"lectures": []}
    else:
        data = {"lectures": []}
    lectures = data.get("lectures", [])
    lectures = [lec for lec in lectures if lec.get("slug") != entry["slug"]]
    lectures.append(entry)
    data["lectures"] = lectures
    idx_path.parent.mkdir(parents=True, exist_ok=True)
    idx_path.write_text(json.dumps(data, ensure_ascii=False, indent=2))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("video", type=Path)
    ap.add_argument("--slug", required=True)
    ap.add_argument("--title", default="")
    ap.add_argument("--speaker", default="")
    ap.add_argument("--course", default="")
    ap.add_argument("--source-name", default="Radiopaedia")
    ap.add_argument("--source-url", default="")
    ap.add_argument("--license", default="")
    ap.add_argument("--prompt", default="")
    ap.add_argument("--work", type=Path, default=None)
    ap.add_argument("--out", type=Path, default=Path("public/lectures"))
    ap.add_argument("--crop", default=None, help="x:y:w:h override")
    ap.add_argument("--cut", type=float, default=6.0)
    ap.add_argument("--min-seg", type=float, default=1.0)
    ap.add_argument("--width", type=int, default=1280)
    ap.add_argument("--quality", type=int, default=80)
    ap.add_argument("--model", default="large-v3")
    ap.add_argument("--cpu-model", default="small.en")
    ap.add_argument("--no-video", action="store_true", help="skip the web video encode")
    ap.add_argument("--video-crf", type=int, default=29)
    ap.add_argument("--redo", action="store_true")
    args = ap.parse_args()

    timings: dict[str, float] = {}

    def tick(name: str, t0: float):
        timings[name] = round(time.time() - t0, 2)
        log(f"[time] {name}: {timings[name]}s")

    video = args.video.expanduser().resolve()
    if not video.exists():
        raise SystemExit(f"video not found: {video}")
    slug = args.slug
    work = (args.work or Path.home() / "Videos" / "work" / slug).expanduser()
    work.mkdir(parents=True, exist_ok=True)
    out_root = args.out.expanduser().resolve()
    out_dir = out_root / slug

    t0 = time.time()
    duration = ffprobe_duration(video)
    full_w, full_h = ffprobe_dims(video)
    tick("probe", t0)

    t0 = time.time()
    if args.crop:
        crop = parse_crop(args.crop)
        crop_path = work / "crop.json"
        crop_path.write_text(json.dumps(list(crop)))
    else:
        crop_path = work / "crop.json"
        crop = None
        if crop_path.exists() and not args.redo:
            try:
                crop = tuple(json.loads(crop_path.read_text()))
            except Exception as e:
                log(f"crop cache unreadable ({e}), re-detecting")
        if crop is None:
            crop = detect_crop(video, duration, full_w, full_h)
            crop_path.write_text(json.dumps(list(crop)))
    x, y, w, h = crop
    log(f"crop: {x}:{y}:{w}:{h} (frame {full_w}x{full_h})")
    tick("crop", t0)

    t0 = time.time()
    tiny_path = work / "tiny.gray"
    tiny_meta_path = work / "tiny.json"
    tw, th = 0, 0
    if tiny_path.exists() and tiny_meta_path.exists() and not args.redo:
        try:
            meta = json.loads(tiny_meta_path.read_text())
            tw, th = int(meta["w"]), int(meta["h"])
        except Exception as e:
            log(f"tiny meta cache unreadable ({e}), regenerating")
            tw, th = 0, 0
    if tw == 0 or th == 0:
        tw, th = make_tiny(video, crop, tiny_path)
        tiny_meta_path.write_text(json.dumps({"w": tw, "h": th}))
    frames = load_tiny(tiny_path, tw, th)
    tick("tiny", t0)

    t0 = time.time()
    segments = segment_slides(frames, duration, args.cut, args.min_seg)
    log(f"segmentation: {len(segments)} slides from {frames.shape[0]} tiny frames")
    tick("segmentation", t0)

    slides_dir = out_dir / "slides"
    slides_dir.mkdir(parents=True, exist_ok=True)

    def extract_all(segs: list[dict]):
        for i, s in enumerate(segs, 1):
            s["image"] = f"slides/{i:03d}.webp"
            s["n"] = i
        for old in slides_dir.glob("*.webp"):
            m = re.match(r"^(\d+)\.webp$", old.name)
            if m and int(m.group(1)) > len(segs):
                old.unlink()
        with ThreadPoolExecutor(max_workers=8) as ex:
            futs = [
                ex.submit(
                    extract_slide, video, crop, s["t"], args.width, slides_dir / f"{s['n']:03d}.webp", args.quality
                )
                for s in segs
            ]
            for f in futs:
                f.result()

    t0 = time.time()
    extract_all(segments)
    tick("extract", t0)

    t0 = time.time()
    ocr_dir = work / "ocr"
    ocr_dir.mkdir(parents=True, exist_ok=True)

    def ocr_all(segs: list[dict]):
        with ThreadPoolExecutor(max_workers=8) as ex:
            futs = []
            for s in segs:
                img_path = out_dir / s["image"]
                cache_path = ocr_dir / f"{s['t']:08.2f}.txt"
                futs.append((s, ex.submit(ocr_image, img_path, cache_path, args.redo)))
            for s, fut in futs:
                s["ocr"] = fut.result()

    ocr_all(segments)
    tick("ocr", t0)

    t0 = time.time()
    if len(segments) > 1:
        merged_segs, merged_groups = merge_builds(segments, out_dir)
        if merged_groups:
            log(f"build merges: {merged_groups}")
            segments = merged_segs
            extract_all(segments)
            ocr_all(segments)
    tick("merge", t0)

    t0 = time.time()
    whisper_segs = transcribe(
        video, work, args.prompt, args.model, args.cpu_model, args.redo
    )
    tick("transcript", t0)

    # slide time ranges: start = segment start, end = next start, last = duration
    for i, s in enumerate(segments):
        s["start_out"] = s["start"]
        if i + 1 < len(segments):
            s["end_out"] = segments[i + 1]["start"]
        else:
            s["end_out"] = duration
        s["transcript_parts"] = []

    for seg in whisper_segs:
        ws, we = seg["start"], seg["end"]
        best = None
        best_overlap = 0.0
        for s in segments:
            overlap = min(we, s["end_out"]) - max(ws, s["start_out"])
            if overlap > best_overlap:
                best_overlap = overlap
                best = s
        if best is None:
            # zero overlap: nearest slide by midpoint
            mid = (ws + we) / 2.0
            best = min(
                segments,
                key=lambda s: 0
                if s["start_out"] <= mid <= s["end_out"]
                else min(abs(mid - s["start_out"]), abs(mid - s["end_out"])),
            )
        text = seg.get("text", "").strip()
        if text:
            best["transcript_parts"].append(text)

    webp_bytes = sum(p.stat().st_size for p in slides_dir.glob("*.webp"))
    t0 = time.time()
    aspect = reduce_aspect(w, h)
    slides_json = []
    for s in segments:
        slides_json.append(
            {
                "n": s["n"],
                "start": round(s["start_out"], 1),
                "end": round(s["end_out"], 1),
                "image": s["image"],
                "title": s.get("title") or pick_title(s["ocr"]),
                "ocr": s["ocr"],
                "transcript": " ".join(s["transcript_parts"]).strip(),
            }
        )
    # editorial layer: tools/lectures/<slug>.notes.json = {"<n>": {"title", "notes": [...]}},
    # written by hand/LLM after the first run; applied only while slide numbering still matches
    notes_file = Path(__file__).parent / "lectures" / f"{slug}.notes.json"
    if notes_file.exists():
        edits = json.loads(notes_file.read_text())
        if len(edits) == len(slides_json):
            for sl in slides_json:
                e = edits.get(str(sl["n"]))
                if e:
                    sl["title"] = e.get("title") or sl["title"]
                    sl["notes"] = e.get("notes", [])
                    for k in ("kind", "figure", "crop"):  # optional editorial overrides
                        if k in e:
                            sl[k] = e[k]
        else:
            log(f"{notes_file.name} has {len(edits)} entries but {len(slides_json)} slides: not applied")
    # does the original slide carry a figure (scan, diagram)? text-only slides are mostly flat
    # background, figure slides are not: share of pixels far from the dominant tone (>= 0.14)
    for sl in slides_json:
        g = Image.open(out_dir / sl["image"]).convert("L").resize((160, 120))
        a = np.asarray(g.filter(ImageFilter.MedianFilter(5))).astype(float)
        bg = np.bincount(a.astype(int).ravel(), minlength=256).argmax()
        sl["figure"] = bool((np.abs(a - bg) > 40).mean() >= 0.14)
    # "crop": [[x0,y0,x1,y1], ...] (fractions of the frame) keeps just the images of a slide,
    # placed side by side at a common height on a transparent background
    for sl in slides_json:
        boxes = sl.pop("crop", None)
        if not boxes:
            continue
        frame = Image.open(out_dir / sl["image"]).convert("RGBA")
        fw, fh = frame.size
        parts = [frame.crop((round(a * fw), round(b * fh), round(c * fw), round(d * fh)))
                 for a, b, c, d in boxes]
        height = max(q.height for q in parts)
        parts = [q.resize((round(q.width * height / q.height), height)) for q in parts]
        gap = 16
        sheet = Image.new("RGBA", (sum(q.width for q in parts) + gap * (len(parts) - 1), height))
        x = 0
        for q in parts:
            sheet.paste(q, (x, 0))
            x += q.width + gap
        (out_dir / "figures").mkdir(exist_ok=True)
        rel = f"figures/{sl['n']:03d}.webp"
        sheet.save(out_dir / rel, "WEBP", quality=args.quality, method=6)
        sl["figureImage"] = rel
        sl["figure"] = True
    source = {
        "name": args.source_name,
        "url": args.source_url,
        "license": args.license,
    }
    lecture = {
        "slug": slug,
        "title": args.title,
        "speaker": args.speaker,
        "course": args.course,
        "source": source,
        "duration": int(round(duration)),
        "slideCount": len(slides_json),
        "aspect": aspect,
        "slides": slides_json,
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    if not args.no_video:
        # slide-area-only H.264 (960 wide, mono 56k audio) so the page can play any section
        vid = out_dir / "video.mp4"
        if args.redo or not vid.exists():
            vw = 960
            vh = int(round(vw * h / w / 2)) * 2
            log(f"encoding web video {vw}x{vh} ...")
            subprocess.run(
                ["ffmpeg", "-v", "error", "-y", "-i", str(video), "-vf",
                 f"crop={w}:{h}:{x}:{y},scale={vw}:{vh}", "-c:v", "libx264", "-preset", "medium",
                 "-crf", str(args.video_crf), "-maxrate", "900k", "-bufsize", "1800k",
                 "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "56k", "-ac", "1",
                 "-movflags", "+faststart", str(vid)],
                check=True,
            )
        lecture["video"] = {"src": "video.mp4"}
    (out_dir / "lecture.json").write_text(
        json.dumps(lecture, ensure_ascii=False, indent=2)
    )
    cover = "slides/001.webp"
    for s in slides_json:
        if s["title"]:
            cover = f"{slug}/{s['image']}"
            break
    else:
        cover = f"{slug}/slides/001.webp"
    entry = {
        "slug": slug,
        "title": args.title,
        "speaker": args.speaker,
        "course": args.course,
        "source": source,
        "duration": lecture["duration"],
        "slideCount": lecture["slideCount"],
        "cover": cover,
    }
    upsert_index(out_root, entry)
    tick("write", t0)

    t0 = time.time()
    make_contact_sheet(
        slides_json, out_dir, work / "contact.jpg"
    )
    tick("contact", t0)

    print(f"slides: {len(slides_json)}")
    print(f"aspect: {aspect}")
    print(f"webp: {webp_bytes / (1024*1024):.2f} MB")
    print("timings: " + ", ".join(f"{k}={v}s" for k, v in timings.items()))
    print(f"out: {out_dir}")
    print(f"contact: {work / 'contact.jpg'}")


if __name__ == "__main__":
    main()
