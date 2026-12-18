import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Play, ScanText, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Lightbox } from "@/components/Lightbox";
import {
  formatTime,
  lectureImageUrl,
  loadLecture,
  type Lecture,
  type LectureSource,
  type LectureSlide,
} from "@/lib/lectures";
import { cn } from "@/lib/utils";

export function LecturePage({ slug, initialSlide }: { slug: string; initialSlide?: number }) {
  const [lecture, setLecture] = useState<Lecture | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(() => Math.max(0, (initialSlide ?? 1) - 1));
  const [ocrOpen, setOcrOpen] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [watching, setWatching] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  // ---- load the lecture ------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    setLecture(null);
    setError(null);
    loadLecture(slug)
      .then((data) => {
        if (cancelled) return;
        setLecture(data);
        setIndex((i) => Math.min(Math.max(0, i), Math.max(0, data.slides.length - 1)));
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  // the route can change without a remount (browser back/forward, edited hash)
  useEffect(() => {
    if (initialSlide == null) return;
    setIndex(Math.max(0, initialSlide - 1));
  }, [initialSlide]);

  const slides = lecture?.slides ?? [];
  const total = slides.length;
  const slide = total > 0 ? slides[Math.min(index, total - 1)] : undefined;

  const goTo = useCallback(
    (i: number) => {
      if (total === 0) return;
      const next = Math.min(total - 1, Math.max(0, i));
      setIndex(next);
      window.history.replaceState(null, "", `#/lectures/${encodeURIComponent(slug)}/${next + 1}`);
    },
    [slug, total],
  );

  const prev = useCallback(() => goTo(index - 1), [goTo, index]);
  const next = useCallback(() => goTo(index + 1), [goTo, index]);

  // the video follows the slide you pick, and the slide follows the video while it plays
  const onVideoTime = useCallback(() => {
    const v = videoRef.current;
    if (!v || total === 0) return;
    const t = v.currentTime;
    const i = slides.findIndex((s) => t >= s.start && t < s.end);
    if (i >= 0 && i !== index) goTo(i);
  }, [slides, total, index, goTo]);

  useEffect(() => {
    const v = videoRef.current;
    const s = slides[index];
    if (!v || !s || v.readyState === 0) return;
    if (v.currentTime < s.start || v.currentTime >= s.end) v.currentTime = s.start;
  }, [index, slides]);

  // ---- per-slide UI resets, preload next image, keep active thumb in view -----
  useEffect(() => {
    setOcrOpen(false);
    setZoom(false);
  }, [index, slug]);

  useEffect(() => {
    if (!lecture) return;
    const upcoming = lecture.slides[index + 1];
    if (!upcoming) return;
    const img = new Image();
    img.src = lectureImageUrl(slug, upcoming.image);
  }, [lecture, slug, index]);

  const stripRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const thumb = thumbRef.current;
    if (!strip || !thumb) return;
    // scroll the strip only — never the window
    const left = thumb.offsetLeft - strip.clientWidth / 2 + thumb.clientWidth / 2;
    strip.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
  }, [index, lecture]);

  // ---- keyboard ---------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      ) {
        return;
      }
      if (zoom) return;
      if (e.key === "ArrowLeft" && index > 0) {
        e.preventDefault();
        prev();
      } else if (e.key === "ArrowRight" && index < total - 1) {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, total, prev, next, zoom]);

  // ---- swipe (touch) ----------------------------------------------------------
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const markSuppressed = () => {
    suppressClick.current = true;
    window.setTimeout(() => (suppressClick.current = false), 400);
  };
  const consumed = () => {
    if (!suppressClick.current) return false;
    suppressClick.current = false;
    return true;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse") return;
    swipe.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start || e.pointerType === "mouse") return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    markSuppressed();
    if (dx < 0) next();
    else prev();
  };

  const backLink = (
    <a
      href="#/lectures"
      className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-2 w-fit gap-1.5")}
    >
      <ArrowLeft className="size-4" /> Lectures
    </a>
  );

  if (error) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6 md:px-6 md:py-8">
        {backLink}
        <div className="mx-auto max-w-xl px-6 py-16 text-center">
          <h1 className="text-lg font-semibold">Could not load this lecture</h1>
          <p className="text-muted-foreground mt-2 text-sm">{error}</p>
        </div>
      </div>
    );
  }

  if (!lecture || !slide) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6 md:px-6 md:py-8">
        {backLink}
        <p className="text-muted-foreground px-6 py-16 text-center text-sm">Loading lecture…</p>
      </div>
    );
  }

  const currentIndex = Math.min(index, slides.length - 1);
  const n = slide.n ?? currentIndex + 1;
  const N = total;
  const alt = slide.title?.trim() || `Slide ${n}`;
  const imageUrl = lectureImageUrl(slug, slide.image);
  const aspectRatio = /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(lecture.aspect ?? "")
    ? lecture.aspect.replace(":", " / ")
    : "4 / 3";

  const openLightbox = () => {
    if (consumed()) return;
    setZoom(true);
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6 md:px-6 md:py-8">
      <header className="flex flex-wrap items-center gap-3">
        {backLink}
        <Separator orientation="vertical" className="h-5" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-semibold tracking-tight sm:text-lg">
            {lecture.title}
          </h1>
          <p className="text-muted-foreground truncate text-xs">
            {lecture.speaker}
            {lecture.course ? ` · ${lecture.course}` : ""}
          </p>
        </div>
      </header>

      <AttributionBar speaker={lecture.speaker} source={lecture.source} />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* ---- slide + controls + strip ---- */}
        <div className="flex min-w-0 flex-col gap-3">
          <div
            className={cn("touch-pan-y", watching && lecture.video && "hidden")}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
          >
            <button
              type="button"
              onClick={openLightbox}
              aria-label={`Enlarge slide ${n}`}
              className="slide-in block w-full cursor-zoom-in overflow-hidden rounded-xl border bg-black shadow-sm focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
              style={{ aspectRatio }}
              key={`${slug}-${currentIndex}`}
            >
              <img
                src={imageUrl}
                alt={alt}
                draggable={false}
                className="h-full w-full object-contain"
              />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={prev}
              disabled={currentIndex === 0}
              aria-label="Previous slide"
              data-lecture-prev
            >
              <ChevronLeft className="size-4" /> Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={next}
              disabled={currentIndex === total - 1}
              aria-label="Next slide"
              data-lecture-next
            >
              Next <ChevronRight className="size-4" />
            </Button>
            <span className="ml-1 text-sm font-medium tabular-nums" data-slide-count>
              {n} / {N}
            </span>
            {lecture.video && (
              <Button
                variant={watching ? "secondary" : "outline"}
                size="sm"
                onClick={() => setWatching((v) => !v)}
                data-watch-section
              >
                {watching ? <X className="size-4" /> : <Play className="size-4" />}
                {watching ? "Close video" : "Watch this section"}
              </Button>
            )}
            <span
              className="text-muted-foreground ml-auto text-xs tabular-nums"
              data-slide-time
            >
              {formatTime(slide.start)}–{formatTime(slide.end)}
            </span>
          </div>

          {lecture.video && watching && (
            <video
              ref={videoRef}
              src={lectureImageUrl(slug, lecture.video.src)}
              controls
              autoPlay
              playsInline
              preload="metadata"
              onLoadedMetadata={(e) => {
                e.currentTarget.currentTime = slide.start;
              }}
              onTimeUpdate={onVideoTime}
              className="slide-in w-full rounded-xl border bg-black shadow-sm"
              style={{ aspectRatio }}
            />
          )}

          <nav
            ref={stripRef}
            aria-label="Slides"
            className="flex gap-2 overflow-x-auto pb-2"
          >
            {slides.map((s, i) => {
              const active = i === currentIndex;
              return (
                <button
                  key={s.n ?? i}
                  type="button"
                  ref={active ? thumbRef : undefined}
                  onClick={() => goTo(i)}
                  aria-label={`Go to slide ${s.n ?? i + 1}`}
                  aria-current={active ? "true" : undefined}
                  data-lecture-thumb={s.n ?? i + 1}
                  data-active={active}
                  className={cn(
                    "aspect-[4/3] w-24 shrink-0 overflow-hidden rounded-md border bg-black transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40",
                    active
                      ? "border-brand ring-brand/40 ring-2"
                      : "opacity-60 hover:opacity-100",
                  )}
                >
                  <img
                    src={lectureImageUrl(slug, s.image)}
                    alt=""
                    loading="lazy"
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                </button>
              );
            })}
          </nav>
        </div>

        {/* ---- notes ---- */}
        <NotesPanel slide={slide} n={n} ocrOpen={ocrOpen} onToggleOcr={() => setOcrOpen((v) => !v)} />
      </div>

      <Reference lecture={lecture} />

      <p className="text-muted-foreground/70 text-center text-xs">
        ←/→ slides · swipe on touch · click the slide to enlarge · <kbd>esc</kbd> closes
      </p>

      <Lightbox
        picture={
          zoom
            ? { src: slide.image, alt, x: 0, y: 0, w: 0, h: 0 }
            : null
        }
        onClose={() => setZoom(false)}
        srcBase={`lectures/${encodeURIComponent(slug)}/`}
      />
    </div>
  );
}

function AttributionBar({ speaker, source }: { speaker: string; source: LectureSource }) {
  const name = source?.name || "Radiopaedia";
  return (
    <p
      className="text-muted-foreground border-border rounded-lg border px-3 py-2 text-xs leading-relaxed"
      data-attribution
    >
      Lecture by {speaker}, courtesy of {name}. Source:{" "}
      {source?.url ? (
        <a
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-brand underline-offset-4 hover:underline"
        >
          {name}
        </a>
      ) : (
        name
      )}
      . Licence: {source?.license || "unknown"}.
    </p>
  );
}

function NotesPanel({
  slide,
  n,
  ocrOpen,
  onToggleOcr,
}: {
  slide: LectureSlide;
  n: number;
  ocrOpen: boolean;
  onToggleOcr: () => void;
}) {
  const transcript = slide.transcript?.trim() ?? "";
  const notes = slide.notes ?? [];
  return (
    <Card className="gap-3 py-4 lg:sticky lg:top-6" data-notes>
      <CardHeader className="gap-1">
        <div className="flex items-baseline justify-between gap-2">
          <CardTitle className="text-muted-foreground text-xs uppercase tracking-wider">
            Notes
          </CardTitle>
          <span className="text-muted-foreground text-xs tabular-nums">Slide {n}</span>
        </div>
        <h2 className="text-base font-semibold leading-snug tracking-tight">
          {slide.title?.trim() || `Slide ${n}`}
        </h2>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {notes.length > 0 ? (
          <ul className="flex list-disc flex-col gap-2 pl-4 text-sm leading-relaxed marker:text-muted-foreground">
            {notes.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">No notes for this slide.</p>
        )}

        {transcript && (
          <div className="border-t pt-3">
            <button
              type="button"
              onClick={onToggleOcr}
              aria-expanded={ocrOpen}
              className="text-muted-foreground hover:text-foreground flex w-full items-center justify-between gap-2 text-xs font-medium uppercase tracking-wider transition-colors"
            >
              <span className="flex items-center gap-1.5">
                <ScanText className="size-3.5" /> Raw transcript
              </span>
              <ChevronDown
                className={cn("size-4 transition-transform", ocrOpen && "rotate-180")}
              />
            </button>
            {ocrOpen && (
              <p className="text-muted-foreground mt-3 text-xs leading-relaxed">
                {transcript}
                <span className="mt-2 block italic">Auto-generated speech-to-text; may contain errors.</span>
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Reference({ lecture }: { lecture: Lecture }) {
  const { speaker, title, course, source } = lecture;
  return (
    <section aria-label="Reference" className="text-muted-foreground rounded-xl border p-4 text-sm">
      <h2 className="text-foreground text-sm font-semibold">Reference</h2>
      <p className="mt-1.5 leading-relaxed">
        {speaker}. <em>{title}</em>
        {course ? ` — ${course}` : ""}. {source.name}.
        {source.license ? ` Licence: ${source.license}.` : ""} Slides are frames from the
        recording; the notes are an edited summary of the narration.
      </p>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-brand inline-flex items-center gap-1 underline-offset-4 hover:underline">
          Original lecture on {source.name} <ExternalLink className="size-3" />
        </a>
      </div>
    </section>
  );
}
