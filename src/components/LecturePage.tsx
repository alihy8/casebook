import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Play, ScanText, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Lightbox } from "@/components/Lightbox";
import { LectureSlide, ReferencesSlide } from "@/components/LectureSlide";
import {
  formatTime,
  lectureImageUrl,
  loadLecture,
  type Lecture,
  type LectureSource,
  type LectureSlide as LectureSlideData,
} from "@/lib/lectures";
import { cn } from "@/lib/utils";

type LectureView = "slides" | "original";
const VIEW_KEY = "lecture-view";

function readView(): LectureView {
  try {
    return localStorage.getItem(VIEW_KEY) === "original" ? "original" : "slides";
  } catch {
    return "slides";
  }
}

export function LecturePage({ slug, initialSlide }: { slug: string; initialSlide?: number }) {
  const [lecture, setLecture] = useState<Lecture | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(() => Math.max(0, (initialSlide ?? 1) - 1));
  const [view, setView] = useState<LectureView>(readView);
  const [ocrOpen, setOcrOpen] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [watching, setWatching] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      /* private mode / storage disabled: the default stays in memory */
    }
  }, [view]);

  // ---- load the lecture ------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    setLecture(null);
    setError(null);
    loadLecture(slug)
      .then((data) => {
        if (cancelled) return;
        setLecture(data);
        // allow the trailing References slide (index === slides.length)
        setIndex((i) => Math.min(Math.max(0, i), data.slides.length));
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
  // Slides mode adds the generated References slide as the last position.
  const deckTotal = view === "slides" ? total + 1 : total;
  const currentIndex = Math.min(Math.max(0, index), Math.max(0, deckTotal - 1));
  const isReferences = view === "slides" && total > 0 && currentIndex === total;
  const slide: LectureSlideData | undefined =
    total > 0 && currentIndex < total ? slides[currentIndex] : undefined;

  // Switching to Original frames (or loading fewer slides) clamps the position.
  useEffect(() => {
    if (total === 0) return;
    const max = view === "slides" ? total : total - 1;
    setIndex((i) => Math.min(Math.max(0, i), max));
  }, [view, total]);

  const goTo = useCallback(
    (i: number) => {
      if (deckTotal === 0) return;
      const next = Math.min(deckTotal - 1, Math.max(0, i));
      setIndex(next);
      window.history.replaceState(null, "", `#/lectures/${encodeURIComponent(slug)}/${next + 1}`);
    },
    [slug, deckTotal],
  );

  const prev = useCallback(() => goTo(currentIndex - 1), [goTo, currentIndex]);
  const next = useCallback(() => goTo(currentIndex + 1), [goTo, currentIndex]);

  // the video follows the slide you pick, and the slide follows the video while it plays
  const onVideoTime = useCallback(() => {
    const v = videoRef.current;
    if (!v || total === 0) return;
    const t = v.currentTime;
    const i = slides.findIndex((s) => t >= s.start && t < s.end);
    if (i >= 0 && i !== currentIndex) goTo(i);
  }, [slides, total, currentIndex, goTo]);

  useEffect(() => {
    const v = videoRef.current;
    const s = slides[currentIndex];
    if (!v || !s || v.readyState === 0) return;
    if (v.currentTime < s.start || v.currentTime >= s.end) v.currentTime = s.start;
  }, [currentIndex, slides]);

  // ---- per-slide UI resets, preload next image, keep active thumb in view -----
  useEffect(() => {
    setOcrOpen(false);
    setZoom(false);
  }, [currentIndex, slug, view]);

  useEffect(() => {
    if (!lecture) return;
    const upcoming = lecture.slides[currentIndex + 1];
    if (!upcoming) return;
    // Slides mode only paints the original frame when it is a figure; keep that next one warm.
    if (view === "original" || upcoming.figure) {
      const img = new Image();
      img.src = lectureImageUrl(slug, upcoming.image);
    }
  }, [lecture, slug, currentIndex, view]);

  const stripRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const thumb = thumbRef.current;
    if (!strip || !thumb) return;
    // scroll the strip only — never the window
    const left = thumb.offsetLeft - strip.clientWidth / 2 + thumb.clientWidth / 2;
    strip.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
  }, [currentIndex, lecture, view]);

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
      if (e.key === "ArrowLeft" && currentIndex > 0) {
        e.preventDefault();
        prev();
      } else if (e.key === "ArrowRight" && currentIndex < deckTotal - 1) {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [currentIndex, deckTotal, prev, next, zoom]);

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

  if (!lecture || total === 0) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6 md:px-6 md:py-8">
        {backLink}
        <p className="text-muted-foreground px-6 py-16 text-center text-sm">Loading lecture…</p>
      </div>
    );
  }

  const n = isReferences ? total + 1 : slide ? (slide.n ?? currentIndex + 1) : currentIndex + 1;
  const N = deckTotal;
  const alt = isReferences ? "References" : slide?.title?.trim() || `Slide ${n}`;
  const imageUrl = slide ? lectureImageUrl(slug, slide.image) : "";
  const aspectRatio = /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(lecture.aspect ?? "")
    ? lecture.aspect.replace(":", " / ")
    : "4 / 3";
  const canWatchSection = !!lecture.video && !isReferences;
  const showVideo = canWatchSection && watching;

  const openLightbox = () => {
    if (consumed()) return;
    if (view === "slides") {
      if (!slide?.figure) return;
    }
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
            className={cn("touch-pan-y", showVideo && "hidden")}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
          >
            {view === "slides" ? (
              isReferences ? (
                <ReferencesSlide key={`${slug}-refs`} lecture={lecture} n={n} />
              ) : slide ? (
                <LectureSlide
                  key={`${slug}-${currentIndex}`}
                  lecture={lecture}
                  slide={slide}
                  n={n}
                  slug={slug}
                  onFigureClick={() => openLightbox()}
                />
              ) : null
            ) : (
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
            )}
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
              disabled={currentIndex === deckTotal - 1}
              aria-label="Next slide"
              data-lecture-next
            >
              Next <ChevronRight className="size-4" />
            </Button>
            <span className="ml-1 text-sm font-medium tabular-nums" data-slide-count>
              {n} / {N}
            </span>
            <div
              role="group"
              aria-label="Slide view"
              className="border-border inline-flex items-center rounded-lg border p-0.5"
            >
              <button
                type="button"
                aria-pressed={view === "slides"}
                onClick={() => setView("slides")}
                data-lecture-view="slides"
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40",
                  view === "slides"
                    ? "bg-brand text-brand-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Slides
              </button>
              <button
                type="button"
                aria-pressed={view === "original"}
                onClick={() => setView("original")}
                data-lecture-view="original"
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40",
                  view === "original"
                    ? "bg-brand text-brand-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Original frames
              </button>
            </div>
            {canWatchSection && (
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
            {slide && (
              <span
                className="text-muted-foreground ml-auto text-xs tabular-nums"
                data-slide-time
              >
                {formatTime(slide.start)}–{formatTime(slide.end)}
              </span>
            )}
          </div>

          {showVideo && (
            <video
              ref={videoRef}
              src={lectureImageUrl(slug, lecture.video!.src)}
              controls
              autoPlay
              playsInline
              preload="metadata"
              onLoadedMetadata={(e) => {
                e.currentTarget.currentTime = slide?.start ?? 0;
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
            {view === "slides" && (
              <button
                key="references"
                type="button"
                ref={currentIndex === total ? thumbRef : undefined}
                onClick={() => goTo(total)}
                aria-label="Go to references"
                aria-current={currentIndex === total ? "true" : undefined}
                data-lecture-thumb="refs"
                data-active={currentIndex === total}
                className={cn(
                  "bg-card text-foreground flex aspect-[4/3] w-24 shrink-0 items-center justify-center rounded-md border text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40",
                  currentIndex === total
                    ? "border-brand ring-brand/40 ring-2"
                    : "opacity-60 hover:opacity-100",
                )}
              >
                Refs
              </button>
            )}
          </nav>
        </div>

        {/* ---- notes ---- */}
        <NotesPanel
          slide={slide}
          n={n}
          isReferences={isReferences}
          view={view}
          ocrOpen={ocrOpen}
          onToggleOcr={() => setOcrOpen((v) => !v)}
        />
      </div>

      <Reference lecture={lecture} />

      <p className="text-muted-foreground/70 text-center text-xs">
        ←/→ slides · swipe on touch ·{" "}
        {view === "slides" ? "click a figure to enlarge" : "click the slide to enlarge"} ·{" "}
        <kbd>esc</kbd> closes
      </p>

      <Lightbox
        picture={
          zoom && slide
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
      .{source?.license ? ` Rights: ${source.license}.` : ""}
    </p>
  );
}

function NotesPanel({
  slide,
  n,
  isReferences,
  view,
  ocrOpen,
  onToggleOcr,
}: {
  slide?: LectureSlideData;
  n: number;
  isReferences: boolean;
  view: LectureView;
  ocrOpen: boolean;
  onToggleOcr: () => void;
}) {
  const transcript = slide?.transcript?.trim() ?? "";
  const notes = slide?.notes ?? [];
  const notesView = view === "slides";

  const transcriptBlock = transcript ? (
    <div className={cn("border-t pt-3", notesView && "pt-2")}>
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
  ) : null;

  const showContent = !notesView || !!slide;

  return (
    <Card className={cn("gap-3 py-4 lg:sticky lg:top-6", !notesView && "gap-3")} data-notes>
      <CardHeader className={cn("gap-1", notesView && "gap-0.5")}>
        <div className="flex items-baseline justify-between gap-2">
          <CardTitle className="text-muted-foreground text-xs uppercase tracking-wider">
            Notes
          </CardTitle>
          <span className="text-muted-foreground text-xs tabular-nums">Slide {n}</span>
        </div>
        <h2 className="text-base font-semibold leading-snug tracking-tight">
          {isReferences ? "References" : slide?.title?.trim() || `Slide ${n}`}
        </h2>
      </CardHeader>
      {showContent && (
        <CardContent className={cn("flex flex-col", notesView ? "gap-2" : "gap-4")}>
          {notesView ? (
            <>
              {slide && (
                <p className="text-muted-foreground text-xs tabular-nums">
                  {formatTime(slide.start)}–{formatTime(slide.end)}
                </p>
              )}
              {transcriptBlock}
            </>
          ) : (
            <>
              {notes.length > 0 ? (
                <ul className="flex list-disc flex-col gap-2 pl-4 text-sm leading-relaxed marker:text-muted-foreground">
                  {notes.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground text-sm">No notes for this slide.</p>
              )}
              {transcriptBlock}
            </>
          )}
        </CardContent>
      )}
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
        {source.license ? ` Rights: ${source.license}.` : ""} The slides on this page were
        redesigned from the original lecture; their notes are a summarised re-organisation of the
        narration, and figures are frames from the original recording.
      </p>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-brand inline-flex items-center gap-1 underline-offset-4 hover:underline">
          Original lecture on {source.name} <ExternalLink className="size-3" />
        </a>
      </div>
    </section>
  );
}
