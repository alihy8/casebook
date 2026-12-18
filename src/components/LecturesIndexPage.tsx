import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, PlayCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  formatDuration,
  loadLectureIndex,
  type LectureIndex,
  type LectureSummary,
} from "@/lib/lectures";
import { cn } from "@/lib/utils";

function coverUrl(cover: string): string {
  return `${import.meta.env.BASE_URL}lectures/${cover}`;
}

export function LecturesIndexPage() {
  const [index, setIndex] = useState<LectureIndex | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadLectureIndex()
      .then((data) => {
        if (!cancelled) setIndex(data);
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  let content: ReactNode;
  if (error) {
    content = (
      <p className="text-muted-foreground mt-10 text-sm" role="alert">
        Could not load lectures: {error}
      </p>
    );
  } else if (index) {
    content =
      index.lectures.length === 0 ? (
        <p className="text-muted-foreground mt-10 text-sm">No lectures published yet.</p>
      ) : (
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {index.lectures.map((lecture) => (
            <LectureCard key={lecture.slug} lecture={lecture} />
          ))}
        </div>
      );
  } else {
    content = <p className="text-muted-foreground mt-10 text-sm">Loading lectures…</p>;
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-10 md:py-14">
      <header className="flex flex-col gap-4">
        <a
          href="#/"
          className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-2 w-fit gap-1.5")}
          data-back-to-cases
        >
          <ArrowLeft className="size-4" /> Case index
        </a>
        <div className="flex flex-row items-center gap-5 sm:gap-6">
          <PlayCircle className="text-brand size-12 shrink-0 sm:size-14" aria-hidden />
          <div className="min-w-0">
            <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
              Lectures
            </h1>
            {index && (
              <p className="text-muted-foreground mt-2 text-sm">
                {index.lectures.length} recorded {index.lectures.length === 1 ? "lecture" : "lectures"}{" "}
                · slides, narration and slide text
              </p>
            )}
          </div>
        </div>
      </header>

      {content}

      <footer className="text-muted-foreground mt-10 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <a href="#/" className="underline-offset-4 hover:underline">
          Fellow Case Conference
        </a>
        <span className="ml-auto">lectures are hosted from public/lectures</span>
      </footer>
    </div>
  );
}

function LectureCard({ lecture }: { lecture: LectureSummary }) {
  return (
    <a
      href={`#/lectures/${encodeURIComponent(lecture.slug)}`}
      data-lecture-card={lecture.slug}
      className="group block rounded-xl focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
    >
      <Card className="group-hover:border-brand/60 group-hover:bg-accent/40 h-full gap-0 overflow-hidden p-0 transition-colors">
        <div className="bg-muted aspect-[4/3] w-full overflow-hidden">
          <img
            src={coverUrl(lecture.cover)}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        </div>
        <CardHeader className="gap-1 px-4 pt-4">
          <div className="flex items-center justify-between gap-2">
            <Badge variant="brand">{lecture.source?.name || "Radiopaedia"}</Badge>
            <span className="text-muted-foreground text-xs tabular-nums">
              {formatDuration(lecture.duration)} · {lecture.slideCount} slides
            </span>
          </div>
          <CardTitle className="mt-1 min-w-0 text-sm leading-snug">
            <span className="line-clamp-2">{lecture.title}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex items-center gap-2 px-4 pb-4 pt-1 text-xs">
          <span className="text-muted-foreground min-w-0 flex-1 truncate">
            {lecture.speaker}
            {lecture.course ? ` · ${lecture.course}` : ""}
          </span>
          <ArrowRight className="text-muted-foreground size-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
        </CardContent>
      </Card>
    </a>
  );
}
