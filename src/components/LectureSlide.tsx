import type { CSSProperties } from "react";
import { lectureImageUrl, type Lecture, type LectureSlide as LectureSlideData } from "@/lib/lectures";

/** 16:9 study slide rendered in HTML/CSS, sized only in container query units so it scales
 *  with whatever column it sits in (inline stage, phone, etc.). */
export function LectureSlide({
  lecture,
  slide,
  n,
  slug,
  onFigureClick,
}: {
  lecture: Lecture;
  slide: LectureSlideData;
  n: number;
  slug: string;
  onFigureClick?: (slide: LectureSlideData) => void;
}) {
  const sourceName = lecture.source?.name || "Radiopaedia";
  const speakerLine = /^(dr|prof)\b/i.test(lecture.speaker)
    ? lecture.speaker
    : `Dr ${lecture.speaker}`;

  if (slide.kind === "title") {
    return (
      <div
        className="slide-in slide-canvas relative aspect-video w-full overflow-hidden rounded-xl border bg-card text-foreground shadow-sm"
        style={containerStyle}
        data-lecture-slide={n}
        data-slide-kind="title"
      >
        <div className="absolute inset-x-0 top-0 bg-brand" style={{ height: "0.55cqw" }} aria-hidden />
        <div className="flex h-full w-full flex-col justify-between" style={titlePad}>
          <div
            className="text-muted-foreground flex items-center font-medium uppercase"
            style={{ gap: "1.5cqw", fontSize: "1.05cqw", letterSpacing: "0.18em" }}
          >
            <span className="bg-brand rounded-full" style={{ height: "0.32cqw", width: "3cqw" }} />
            Lecture
          </div>
          <div className="flex flex-col" style={{ gap: "1.9cqw" }}>
            <h1
              className="font-semibold text-balance"
              style={{ fontSize: "4.5cqw", lineHeight: 1.08, letterSpacing: "-0.022em" }}
            >
              {lecture.title}
            </h1>
            <div className="flex flex-col" style={{ gap: "0.9cqw" }}>
              <p style={{ fontSize: "1.95cqw", lineHeight: 1.2, fontWeight: 500 }}>{speakerLine}</p>
              {lecture.course && (
                <p className="text-muted-foreground" style={{ fontSize: "1.35cqw", lineHeight: 1.3 }}>
                  {lecture.course}
                </p>
              )}
            </div>
          </div>
          <p className="text-muted-foreground" style={{ fontSize: "1.02cqw", lineHeight: 1.4 }}>
            Study slides based on the original {sourceName} lecture
          </p>
        </div>
      </div>
    );
  }

  if (slide.kind === "section") {
    return (
      <div
        className="slide-in slide-canvas relative aspect-video w-full overflow-hidden rounded-xl border bg-card text-foreground shadow-sm"
        style={containerStyle}
        data-lecture-slide={n}
        data-slide-kind="section"
      >
        <div className="absolute inset-x-0 top-0 bg-brand" style={{ height: "0.55cqw" }} aria-hidden />
        <div
          className="flex h-full w-full flex-col items-center justify-center text-center"
          style={{ padding: "5cqw" }}
        >
          <div className="flex flex-col items-center" style={{ gap: "1.8cqw", maxWidth: "82%" }}>
            <span
              className="text-brand flex items-center font-semibold uppercase"
              style={{ gap: "1.1cqw", fontSize: "1.15cqw", letterSpacing: "0.22em" }}
            >
              <span className="bg-brand rounded-full" style={{ height: "0.3cqw", width: "2.6cqw" }} />
              Section
            </span>
            <h2
              className="font-semibold text-balance"
              style={{ fontSize: "4.6cqw", lineHeight: 1.1, letterSpacing: "-0.02em" }}
            >
              {slide.title}
            </h2>
          </div>
        </div>
        <NumberChip n={n} />
      </div>
    );
  }

  const notes = (slide.notes ?? []).map((t) => t.trim()).filter(Boolean);
  const split = !!slide.figure && notes.length > 0;
  const totalChars = notes.join(" ").length;
  const bulletSize = bulletFontSize(totalChars, split);
  const imageUrl = lectureImageUrl(slug, slide.figureImage ?? slide.image);

  const figure = (
    <FigureFrame
      imageUrl={imageUrl}
      title={slide.title}
      caption={`Figure: original lecture frame — ${lecture.speaker}, ${sourceName}`}
      onFigureClick={onFigureClick ? () => onFigureClick(slide) : undefined}
      large={!split}
    />
  );

  return (
    <div
      className="slide-in slide-canvas relative aspect-video w-full overflow-hidden rounded-xl border bg-card text-foreground shadow-sm"
      style={containerStyle}
      data-lecture-slide={n}
      data-slide-kind="content"
    >
      <div className="flex h-full w-full flex-col" style={contentPad}>
        <div className="flex shrink-0 flex-col" style={{ gap: "0.95cqw" }}>
          <span className="bg-brand rounded-full" style={{ height: "0.4cqw", width: "3.2cqw" }} />
          <h2
            className="font-semibold"
            style={{ fontSize: "3.2cqw", lineHeight: 1.14, letterSpacing: "-0.015em" }}
          >
            {slide.title}
          </h2>
        </div>

        {notes.length === 0 && slide.figure ? (
          <div className="flex min-h-0 flex-1 flex-col" style={{ marginTop: "1.5cqw" }}>
            {figure}
          </div>
        ) : notes.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <p className="text-muted-foreground" style={{ fontSize: "1.6cqw" }}>
              No summary points for this slide.
            </p>
          </div>
        ) : split ? (
          <div
            className="grid min-h-0 flex-1"
            style={{
              marginTop: "1.7cqw",
              gridTemplateColumns: "minmax(0, 50fr) minmax(0, 50fr)",
              gap: "2.4cqw",
            }}
          >
            <BulletList notes={notes} size={bulletSize} />
            {figure}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col" style={{ marginTop: "1.5cqw" }}>
            {slide.figure ? figure : <BulletList notes={notes} size={bulletSize} />}
          </div>
        )}
      </div>
      <NumberChip n={n} />
    </div>
  );
}

/** Final deck slide: references, adaptation note and licence, generated from lecture metadata. */
export function ReferencesSlide({ lecture, n }: { lecture: Lecture; n: number }) {
  const { speaker, title, course, source } = lecture;
  const sourceName = source?.name || "Radiopaedia";
  const license = source?.license?.trim() ?? "";
  return (
    <div
      className="slide-in slide-canvas relative aspect-video w-full overflow-hidden rounded-xl border bg-card text-foreground shadow-sm"
      style={containerStyle}
      data-lecture-slide={n}
      data-slide-kind="references"
    >
      <div className="flex h-full w-full flex-col" style={contentPad}>
        <div className="flex shrink-0 flex-col" style={{ gap: "0.95cqw" }}>
          <span className="bg-brand rounded-full" style={{ height: "0.4cqw", width: "3.2cqw" }} />
          <h2
            className="font-semibold"
            style={{ fontSize: "3.2cqw", lineHeight: 1.14, letterSpacing: "-0.015em" }}
          >
            References
          </h2>
        </div>
        <ol
          className="text-foreground flex min-h-0 flex-1 list-decimal flex-col justify-center marker:font-semibold"
          style={{
            marginTop: "1.6cqw",
            paddingLeft: "2.4cqw",
            gap: "1.5cqw",
            fontSize: "2.05cqw",
            lineHeight: 1.44,
            overflow: "hidden",
          }}
        >
          <li style={{ paddingLeft: "0.5cqw" }}>
            {speaker}. {title}. {course ? `${course}. ` : ""}
            {sourceName}.
            {source?.url ? (
              <>
                {" "}
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-brand break-words underline underline-offset-[0.22cqw]"
                >
                  {source.url}
                </a>
              </>
            ) : null}
          </li>
          <li style={{ paddingLeft: "0.5cqw" }}>
            These study slides were redesigned by us from the original lecture. The slides&apos;
            content is summarised and re-organised from the narration; figures are frames from the
            original recording and belong to {speaker} / {sourceName}.
          </li>
          {license ? (
            <li style={{ paddingLeft: "0.5cqw" }}>
              Rights: {license}.
            </li>
          ) : null}
        </ol>
      </div>
      <NumberChip n={n} />
    </div>
  );
}

const containerStyle: CSSProperties = {
  containerType: "inline-size",
  // containment is the safety net; sizing steps below keep content inside the 16:9 box
  contain: "layout paint",
};

const titlePad: CSSProperties = { padding: "5cqw" };
const contentPad: CSSProperties = {
  padding: "4.2cqw",
  paddingBottom: "5.6cqw",
};

function bulletFontSize(chars: number, split: boolean): number {
  if (split) {
    if (chars <= 160) return 2.8;
    if (chars <= 320) return 2.4;
    return 2.05;
  }
  if (chars <= 220) return 3.3;
  if (chars <= 400) return 2.85;
  return 2.4;
}

function BulletList({ notes, size }: { notes: string[]; size: number }) {
  return (
    <ul
      className="flex h-full min-h-0 flex-col justify-center"
      style={{
        gap: "1.05cqw",
        fontSize: `${size}cqw`,
        lineHeight: 1.34,
        overflow: "hidden",
        listStyle: "none",
        margin: 0,
        padding: 0,
      }}
    >
      {notes.map((t, i) => (
        <li key={i} className="flex" style={{ gap: "1.1cqw" }}>
          <span
            className="bg-brand shrink-0 rounded-full"
            style={{ width: "0.52cqw", height: "0.52cqw", marginTop: "0.48em" }}
            aria-hidden
          />
          <span className="min-w-0 text-pretty">{t}</span>
        </li>
      ))}
    </ul>
  );
}

function FigureFrame({
  imageUrl,
  title,
  caption,
  onFigureClick,
  large,
}: {
  imageUrl: string;
  title: string;
  caption: string;
  onFigureClick?: () => void;
  large?: boolean;
}) {
  const frame = (
    <img
      src={imageUrl}
      alt={`Figure from the original lecture: ${title}`}
      draggable={false}
      loading="lazy"
      className="absolute inset-0 h-full w-full object-contain"
    />
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col" style={{ gap: "0.8cqw" }}>
      {onFigureClick ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onFigureClick();
          }}
          aria-label={`Enlarge figure for ${title}`}
          data-figure-button
          className="relative min-h-0 flex-1 cursor-zoom-in rounded-[0.9cqw] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
        >
          {frame}
        </button>
      ) : (
        <div className="relative min-h-0 flex-1">{frame}</div>
      )}
      <p
        className="text-muted-foreground shrink-0"
        style={{ fontSize: large ? "1.2cqw" : "1.1cqw", lineHeight: 1.35 }}
      >
        {caption}
      </p>
    </div>
  );
}

function NumberChip({ n }: { n: number }) {
  return (
    <span
      className="border-brand/50 bg-brand/15 text-foreground absolute inline-flex items-center justify-center rounded-full border font-semibold tabular-nums"
      style={{
        left: "4.2cqw",
        bottom: "2.4cqw",
        padding: "0.3cqw 1.05cqw",
        fontSize: "1.2cqw",
        lineHeight: 1.3,
      }}
      data-slide-chip
    >
      {n}
    </span>
  );
}
