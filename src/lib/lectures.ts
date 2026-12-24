/** Shape of public/lectures/index.json and public/lectures/<slug>/lecture.json,
 *  produced by tools/lecture.py from recorded lecture videos. */

export type LectureSource = {
  name: string;
  url: string;
  license: string;
};

export type LectureSummary = {
  slug: string;
  title: string;
  speaker: string;
  course: string;
  source: LectureSource;
  /** seconds */
  duration: number;
  slideCount: number;
  /** relative to public/lectures/, e.g. "skull-base/slides/001.webp" */
  cover: string;
};

export type LectureIndex = {
  lectures: LectureSummary[];
};

export type LectureSlide = {
  /** 1-based slide number */
  n: number;
  /** seconds */
  start: number;
  end: number;
  /** relative to public/lectures/<slug>/, e.g. "slides/001.webp" */
  image: string;
  title: string;
  ocr: string;
  /** raw speech-to-text for this slide */
  transcript: string;
  /** edited study summary, one short point per entry */
  notes?: string[];
  /** title opener, section divider, or end-of-lecture slide (absent = content) */
  kind?: "title" | "section" | "end";
  /** true when the original frame contains a scan/diagram worth showing as a figure */
  figure?: boolean;
  /** just the images cut out of the frame, when the frame also carries text */
  figureImage?: string;
};

export type Lecture = {
  slug: string;
  title: string;
  speaker: string;
  course: string;
  source: LectureSource;
  /** seconds */
  duration: number;
  slideCount: number;
  /** e.g. "4:3" */
  aspect: string;
  /** the recording, when it can be embedded (path relative to public/lectures/<slug>/) */
  video?: { src: string };
  slides: LectureSlide[];
};

declare const __BUILD_ID__: string;

export async function loadLectureIndex(): Promise<LectureIndex> {
  const res = await fetch(`${import.meta.env.BASE_URL}lectures/index.json?v=${__BUILD_ID__}`);
  if (!res.ok) throw new Error(`could not load lectures index (${res.status})`);
  return (await res.json()) as LectureIndex;
}

export async function loadLecture(slug: string): Promise<Lecture> {
  const res = await fetch(
    `${import.meta.env.BASE_URL}lectures/${encodeURIComponent(slug)}/lecture.json?v=${__BUILD_ID__}`,
  );
  if (!res.ok) throw new Error(`could not load lecture "${slug}" (${res.status})`);
  return (await res.json()) as Lecture;
}

/** Clock format: m:ss under an hour, h:mm:ss from an hour on. */
export function formatTime(sec: number): string {
  const total = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Human duration for cards: "45 s", "12 min", "1 h 05 min". */
export function formatDuration(sec: number): string {
  const total = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  if (total < 60) return `${total} s`;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h > 0) return m > 0 ? `${h} h ${String(m).padStart(2, "0")} min` : `${h} h`;
  return `${m} min`;
}

export function lectureImageUrl(slug: string, image: string): string {
  return `${import.meta.env.BASE_URL}lectures/${encodeURIComponent(slug)}/${image}`;
}
