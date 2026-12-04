import path from "node:path";
import { getI18n, type SupportedLanguage } from "./i18n/index.js";
import { type SrtEntry, stringifySrt } from "./srt.js";

export type OutputFormat = "srt" | "vtt" | "txt" | "json";

export const SUPPORTED_FORMATS: readonly OutputFormat[] = ["srt", "vtt", "txt", "json"] as const;

export interface ChapterItem {
  timestamp: string;
  seconds: number;
  title: string;
}

export const MIN_CHAPTER_SECONDS = 10;
export const MIN_YOUTUBE_CHAPTERS = 3;

export interface NormalizeChaptersOptions {
  targetLang: string;
  endSeconds?: number | undefined;
}

/** Normalizes chapter boundaries without changing the raw LLM result. */
export function normalizeChapters(
  chapters: ChapterItem[],
  options: NormalizeChaptersOptions,
): ChapterItem[] {
  const sorted = chapters
    .filter((chapter) => chapter.title.trim() !== "")
    .map((chapter) => ({ ...chapter }))
    .sort((a, b) => a.seconds - b.seconds);
  const unique = sorted.filter((chapter, index) => chapter.seconds !== sorted[index - 1]?.seconds);
  const first = unique[0];
  if (!first) return [];

  if (first.seconds > 0) {
    if (first.seconds <= 30) {
      first.seconds = 0;
    } else {
      unique.unshift({
        timestamp: "00:00",
        seconds: 0,
        title: options.targetLang.toLowerCase().startsWith("ja")
          ? "イントロダクション"
          : "Introduction",
      });
    }
  }

  const result: ChapterItem[] = [];
  for (const chapter of unique) {
    const previous = result.at(-1);
    if (previous && chapter.seconds - previous.seconds < MIN_CHAPTER_SECONDS) {
      // Keep the opening title; later short chapters merge into their predecessor.
      if (result.length === 1) continue;
      result.pop();
    }
    result.push(chapter);
  }

  if (options.endSeconds !== undefined) {
    while (result.length > 1) {
      const last = result.at(-1);
      if (!last || options.endSeconds - last.seconds >= MIN_CHAPTER_SECONDS) break;
      result.pop();
    }
  }

  return result.map((chapter) => ({
    ...chapter,
    timestamp: secondsToTimestamp(chapter.seconds),
  }));
}

export type ChaptersFormat = "txt" | "json" | "vtt";
export const SUPPORTED_CHAPTERS_FORMATS: readonly ChaptersFormat[] = [
  "txt",
  "json",
  "vtt",
] as const;

export interface SummaryTopic {
  timestamp: string;
  title: string;
  description: string;
}

export interface SummaryResult {
  title: string;
  summary: string;
  keyPoints: string[];
  topics: SummaryTopic[];
}

export type SummaryFormat = "md" | "txt" | "json";
export const SUPPORTED_SUMMARY_FORMATS: readonly SummaryFormat[] = ["md", "txt", "json"] as const;

/**
 * Converts a total number of seconds into standard timestamp format (MM:SS or HH:MM:SS).
 */
export function secondsToTimestamp(totalSeconds: number): string {
  const rounded = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;

  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");

  if (hours > 0) {
    const hh = String(hours).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Converts timestamp string (MM:SS, HH:MM:SS, or H:MM:SS) into total seconds.
 */
export function timestampToSeconds(timestamp: string): number {
  const parts = timestamp
    .trim()
    .split(":")
    .map((p) => Number.parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) {
    return 0;
  }

  if (parts.length === 3) {
    const [h = 0, m = 0, s = 0] = parts;
    return Math.floor(h * 3600 + m * 60 + s);
  }
  if (parts.length === 2) {
    const [m = 0, s = 0] = parts;
    return Math.floor(m * 60 + s);
  }
  if (parts.length === 1) {
    return Math.floor(parts[0] ?? 0);
  }
  return 0;
}

/**
 * Converts seconds into WebVTT timestamp format (HH:MM:SS.000).
 */
export function secondsToVttTimestamp(totalSeconds: number): string {
  const safeSeconds = Math.max(0, totalSeconds);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = Math.floor(safeSeconds % 60);
  const milliseconds = Math.floor((safeSeconds % 1) * 1000);

  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  const ms = String(milliseconds).padStart(3, "0");

  return `${hh}:${mm}:${ss}.${ms}`;
}

/**
 * Validates and parses chapter format.
 */
export function parseChaptersFormat(
  input?: string,
  lang?: SupportedLanguage | string,
): ChaptersFormat {
  if (!input?.trim()) {
    return "txt";
  }
  const normalized = input.trim().toLowerCase();
  if (SUPPORTED_CHAPTERS_FORMATS.includes(normalized as ChaptersFormat)) {
    return normalized as ChaptersFormat;
  }
  throw new Error(
    getI18n(lang).chapters.unsupportedFormat(input, SUPPORTED_CHAPTERS_FORMATS.join(", ")),
  );
}

/**
 * Validates and parses summary format.
 */
export function parseSummaryFormat(
  input?: string,
  lang?: SupportedLanguage | string,
): SummaryFormat {
  if (!input?.trim()) {
    return "md";
  }
  const normalized = input.trim().toLowerCase();
  if (SUPPORTED_SUMMARY_FORMATS.includes(normalized as SummaryFormat)) {
    return normalized as SummaryFormat;
  }
  throw new Error(
    getI18n(lang).summarize.unsupportedFormat(input, SUPPORTED_SUMMARY_FORMATS.join(", ")),
  );
}

/**
 * Formats chapters into requested output format (txt, json, vtt).
 */
export function formatChapters(
  chapters: ChapterItem[],
  format: ChaptersFormat,
  mediaDurationSeconds?: number,
): string {
  if (chapters.length === 0) {
    return format === "json" ? "[]\n" : format === "vtt" ? "WEBVTT\n" : "";
  }

  switch (format) {
    case "txt": {
      // YouTube format: "00:00 Title"
      return `${chapters.map((c) => `${c.timestamp} ${c.title}`).join("\n")}\n`;
    }
    case "json": {
      return `${JSON.stringify(chapters, null, 2)}\n`;
    }
    case "vtt": {
      // WebVTT Chapters format
      const blocks: string[] = [];
      for (let i = 0; i < chapters.length; i++) {
        const current = chapters[i];
        if (!current) continue;
        const startSec = current.seconds;
        const nextChapter = chapters[i + 1];
        const endSec =
          nextChapter !== undefined
            ? nextChapter.seconds
            : mediaDurationSeconds !== undefined && mediaDurationSeconds > startSec
              ? mediaDurationSeconds
              : startSec + 60; // fallback 60s for final chapter if duration unknown

        const startVtt = secondsToVttTimestamp(startSec);
        const endVtt = secondsToVttTimestamp(endSec);
        blocks.push(`${startVtt} --> ${endVtt}\n${current.title}`);
      }
      return `WEBVTT\n\n${blocks.join("\n\n")}\n`;
    }
  }
}

function parseTxtChapterStarts(content: string, invalidLine: (line: number) => string) {
  return content.split("\n").flatMap((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return [];
    const match = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\s+(.+)$/.exec(trimmed);
    const [, hours, minutes, seconds, title] = match ?? [];
    if (!title || Number(seconds) >= 60 || (hours !== undefined && Number(minutes) >= 60)) {
      throw new Error(invalidLine(index + 1));
    }
    return [{ seconds: timestampToSeconds(`${hours ?? "0"}:${minutes}:${seconds}`), title }];
  });
}

function parseJsonChapterStarts(content: string, invalidJson: string) {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    throw new Error(invalidJson);
  }
  if (!Array.isArray(data)) throw new Error(invalidJson);
  return data.map((item: unknown) => {
    if (typeof item !== "object" || item === null || !("seconds" in item) || !("title" in item)) {
      throw new Error(invalidJson);
    }
    const { seconds, title } = item;
    if (
      typeof seconds !== "number" ||
      !Number.isFinite(seconds) ||
      seconds < 0 ||
      typeof title !== "string" ||
      !title.trim()
    ) {
      throw new Error(invalidJson);
    }
    return { seconds, title };
  });
}

function parseVttChapterStarts(content: string, invalidVtt: string) {
  if (!/^WEBVTT(?:[ \t]|\r?\n|$)/.test(content)) throw new Error(invalidVtt);
  return content.split(/\r?\n(?:[^\S\r\n]*\r?\n)+/).flatMap((block) => {
    const lines = block.split(/\r?\n/);
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex === -1) return [];

    const timing = lines[timingIndex]?.trim() ?? "";
    const match = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})\s*-->/.exec(timing);
    const title = lines
      .slice(timingIndex + 1)
      .map((line) => line.trim())
      .filter(Boolean)
      .join(" ");
    if (!match || !title) throw new Error(invalidVtt);
    const [, hours = "0", minutes, seconds, milliseconds] = match;
    const start =
      timestampToSeconds(`${hours}:${minutes}:${seconds}`) + Number(milliseconds) / 1000;
    if (!Number.isFinite(start)) throw new Error(invalidVtt);
    return [{ seconds: start, title }];
  });
}

/** Parses the contents of a chapter file for embedding in a video. */
export function parseChaptersFile(filePath: string, content: string, lang?: string): ChapterItem[] {
  const m = getI18n(lang).embed;
  const file = path.basename(filePath);
  const text = content.replace(/^\uFEFF/, "");
  let starts: Array<Pick<ChapterItem, "seconds" | "title">>;
  switch (path.extname(file).toLowerCase()) {
    case ".txt":
      starts = parseTxtChapterStarts(text, (line) => m.chaptersInvalidLine(file, line));
      break;
    case ".json":
      starts = parseJsonChapterStarts(text, m.chaptersInvalidJson(file));
      break;
    case ".vtt":
      starts = parseVttChapterStarts(text, m.chaptersInvalidVtt(file));
      break;
    default:
      throw new Error(m.chaptersUnsupportedFormat(file));
  }
  if (!starts.length) throw new Error(m.chaptersEmpty(file));

  let previousMs = -1;
  return starts
    .sort((a, b) => a.seconds - b.seconds)
    .map(({ seconds, title }) => {
      const timestamp = secondsToTimestamp(seconds);
      const startMs = Math.round(seconds * 1000);
      if (previousMs === startMs) throw new Error(m.chaptersDuplicateStart(file, timestamp));
      previousMs = startMs;
      return { timestamp, seconds, title };
    });
}

/**
 * Formats summary into requested output format (md, txt, json).
 */
export function formatSummary(summary: SummaryResult, format: SummaryFormat): string {
  switch (format) {
    case "md": {
      const lines: string[] = [
        `# ${summary.title}`,
        "",
        "## Summary",
        summary.summary,
        "",
        "## Key Points",
        ...summary.keyPoints.map((point) => `- ${point}`),
        "",
        "## Topics",
        ...summary.topics.map(
          (topic) => `- **[${topic.timestamp}] ${topic.title}**: ${topic.description}`,
        ),
        "",
      ];
      return lines.join("\n");
    }
    case "txt": {
      const divider = "=".repeat(50);
      const lines: string[] = [
        divider,
        summary.title,
        divider,
        "",
        "[Summary]",
        summary.summary,
        "",
        "[Key Points]",
        ...summary.keyPoints.map((point) => `• ${point}`),
        "",
        "[Topics]",
        ...summary.topics.map(
          (topic) => `• [${topic.timestamp}] ${topic.title}: ${topic.description}`,
        ),
        "",
      ];
      return lines.join("\n");
    }
    case "json": {
      return `${JSON.stringify(summary, null, 2)}\n`;
    }
  }
}

/**
 * Validates and parses a comma-separated format string into an array of OutputFormat.
 * Example: "srt,vtt,txt" -> ["srt", "vtt", "txt"]
 */
export function parseOutputFormats(
  input?: string,
  lang?: SupportedLanguage | string,
): OutputFormat[] {
  if (!input?.trim()) {
    return ["srt"];
  }

  const rawTokens = input
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);

  if (rawTokens.length === 0) {
    return ["srt"];
  }

  const formats: OutputFormat[] = [];
  const seen = new Set<string>();

  for (const token of rawTokens) {
    if (!SUPPORTED_FORMATS.includes(token as OutputFormat)) {
      const i18n = getI18n(lang);
      throw new Error(i18n.pipeline.unsupportedFormat(token, SUPPORTED_FORMATS.join(", ")));
    }
    if (!seen.has(token)) {
      seen.add(token);
      formats.push(token as OutputFormat);
    }
  }

  return formats.length > 0 ? formats : ["srt"];
}

/**
 * Converts structured SrtEntry objects into a WebVTT formatted string.
 */
export function stringifyVtt(entries: SrtEntry[]): string {
  if (entries.length === 0) {
    return "WEBVTT\n";
  }

  const body = entries
    .map((entry, index) => {
      const id = entry.id || index + 1;
      const startTime = entry.startTime.replace(",", ".");
      const endTime = entry.endTime.replace(",", ".");
      return `${id}\n${startTime} --> ${endTime}\n${entry.text}`;
    })
    .join("\n\n");

  return `WEBVTT\n\n${body}\n`;
}

/**
 * Converts structured SrtEntry objects into plain text transcript without timestamps.
 */
export function stringifyTxt(entries: SrtEntry[]): string {
  if (entries.length === 0) {
    return "";
  }

  return `${entries.map((entry) => entry.text).join("\n")}\n`;
}

/**
 * Converts structured SrtEntry objects into formatted JSON string.
 */
export function stringifyJson(entries: SrtEntry[]): string {
  return `${JSON.stringify(
    entries.map(({ id, startTime, endTime, text }) => ({ id, startTime, endTime, text })),
    null,
    2,
  )}\n`;
}

/**
 * Formats structured SrtEntry objects into the requested output format.
 */
export function formatEntries(entries: SrtEntry[], format: OutputFormat): string {
  switch (format) {
    case "srt":
      return stringifySrt(entries);
    case "vtt":
      return stringifyVtt(entries);
    case "txt":
      return stringifyTxt(entries);
    case "json":
      return stringifyJson(entries);
  }
}
