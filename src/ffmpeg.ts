import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import type { ChapterItem } from "./formatter.js";
import { getI18n } from "./i18n/index.js";
import { getLanguageDisplayName, toIso6392 } from "./languages.js";
import type { TranscriberLimits } from "./transcribe/transcriber.js";

export interface ExtractedAudioResult {
  audioPaths: string[];
  durations?: number[] | undefined;
  cleanup: () => Promise<void>;
}

/**
 * Resolves the path to the ffprobe executable corresponding to the given ffmpeg path.
 */
export function resolveFfprobePath(ffmpegPath: string): string {
  if (/(^|[/\\])ffmpeg(\.[a-z0-9]+)?$/i.test(ffmpegPath)) {
    return ffmpegPath.replace(
      /(^|[/\\])ffmpeg(\.[a-z0-9]+)?$/i,
      (_match, prefix: string, ext: string | undefined) => `${prefix}ffprobe${ext ?? ""}`,
    );
  }
  const parsed = path.parse(ffmpegPath);
  const ext = parsed.ext;
  const probeName = ext ? `ffprobe${ext}` : "ffprobe";
  if (!parsed.dir) {
    return probeName;
  }
  return ffmpegPath.slice(0, ffmpegPath.length - parsed.base.length) + probeName;
}

/** Reads the video's duration and chapter count in a single ffprobe call. */
export async function probeVideoChapters(videoPath: string, ffmpegPath: string, lang?: string) {
  try {
    const { stdout } = await execa(resolveFfprobePath(ffmpegPath), [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-show_chapters",
      "-of",
      "json",
      videoPath,
    ]);
    const result = JSON.parse(stdout) as {
      format?: { duration?: unknown };
      chapters?: unknown;
    } | null;
    const duration = result?.format?.duration;
    const durationSeconds =
      typeof duration === "string" || typeof duration === "number" ? Number(duration) : NaN;
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new Error("format.duration must be a positive finite number");
    }
    const chapterList = result?.chapters;
    if (chapterList !== undefined && !Array.isArray(chapterList)) {
      throw new Error("chapters must be an array");
    }
    return { durationSeconds, chapterCount: chapterList?.length ?? 0 };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(getI18n(lang).embed.chaptersProbeFailed(path.basename(videoPath), detail));
  }
}

/**
 * Accurately measures the duration of a media file in seconds (with millisecond precision).
 * Uses ffprobe if available, falling back to parsing ffmpeg stderr.
 */
export async function getMediaDurationInSeconds(
  filePath: string,
  ffmpegPath = "ffmpeg",
): Promise<number> {
  // 1. Try ffprobe first for high-precision float duration
  const ffprobePath = resolveFfprobePath(ffmpegPath);
  try {
    const { stdout } = await execa(ffprobePath, [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath,
    ]);
    const duration = parseFloat(stdout.trim());
    if (!Number.isNaN(duration) && Number.isFinite(duration) && duration > 0) {
      return duration;
    }
  } catch (_ffprobeErr) {
    // Fallback to ffmpeg if ffprobe is unavailable or failed
  }

  // 2. Fallback: Parse "Duration: HH:MM:SS.xx" from ffmpeg stderr
  try {
    const result = await execa(ffmpegPath, ["-i", filePath, "-f", "null", "-"]).catch(
      (err: { stdout?: string; stderr?: string }) => err,
    );
    const output = `${result.stdout || ""} ${result.stderr || ""}`;
    const match = output.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
    if (match?.[1] && match[2] && match[3]) {
      const hours = parseInt(match[1], 10);
      const minutes = parseInt(match[2], 10);
      const seconds = parseFloat(match[3]);
      const totalSeconds = hours * 3600 + minutes * 60 + seconds;
      if (!Number.isNaN(totalSeconds) && Number.isFinite(totalSeconds) && totalSeconds > 0) {
        return totalSeconds;
      }
    }
  } catch (_ffmpegErr) {
    // Ignore error
  }

  return 0;
}

/**
 * Checks if the ffmpeg binary is available and executable.
 */
export async function checkFfmpeg(ffmpegPath: string, lang?: string | undefined): Promise<void> {
  try {
    await execa(ffmpegPath, ["-version"]);
  } catch (_error) {
    throw new Error(getI18n(lang).ffmpeg.notFound(ffmpegPath));
  }
}

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".wav",
  ".m4a",
  ".aac",
  ".flac",
  ".ogg",
  ".opus",
  ".wma",
  ".aiff",
  ".aif",
  ".alac",
  ".m4b",
  ".oga",
]);

export const SUPPORTED_VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".mkv",
  ".mov",
  ".avi",
  ".webm",
  ".flv",
  ".wmv",
  ".m4v",
  ".ts",
  ".mts",
  ".3gp",
  ".ogv",
]);

/**
 * Checks if the file extension corresponds to a supported audio format.
 */
export function isAudioFile(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return SUPPORTED_AUDIO_EXTENSIONS.has(ext);
}

/**
 * Checks if the file extension corresponds to a supported video format.
 */
export function isVideoFile(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return SUPPORTED_VIDEO_EXTENSIONS.has(ext);
}

/**
 * Checks if the file extension corresponds to a supported video or audio format.
 */
export function isSupportedMediaFile(filePath: string): boolean {
  return isAudioFile(filePath) || isVideoFile(filePath);
}

const SILENCE_NOISE_DB = -35;
const SILENCE_MIN_SECONDS = 0.3;
const SILENCE_LOOKBACK_SECONDS = 30;

export interface SilenceInterval {
  start: number;
  end: number;
}

export interface AudioSplitPoint {
  seconds: number;
  noSilence: boolean;
}

/** Parses silencedetect events, including an unfinished silence at the end. */
export function parseSilenceIntervals(stderr: string, totalSeconds: number): SilenceInterval[] {
  const intervals: SilenceInterval[] = [];
  let start: number | undefined;
  const events = stderr.matchAll(/silence_(start|end):\s*(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/gi);
  for (const event of events) {
    const seconds = Number(event[2]);
    if (event[1] === "start") {
      start = Math.max(0, seconds);
    } else if (start !== undefined) {
      intervals.push({ start, end: seconds });
      start = undefined;
    }
  }
  if (start !== undefined) intervals.push({ start, end: totalSeconds });
  return intervals;
}

/** Chooses the latest silence midpoint in the window before each successive target. */
export function planAudioSplitPoints(
  totalSeconds: number,
  silences: readonly SilenceInterval[],
  segmentSeconds: number,
): AudioSplitPoint[] {
  const points: AudioSplitPoint[] = [];
  if (!Number.isFinite(totalSeconds) || !Number.isFinite(segmentSeconds) || segmentSeconds <= 0) {
    return points;
  }
  let start = 0;
  while (totalSeconds - start > segmentSeconds) {
    const target = start + segmentSeconds;
    let latestMidpoint: number | undefined;
    for (const silence of silences) {
      const midpoint = (silence.start + silence.end) / 2;
      if (
        midpoint > target - SILENCE_LOOKBACK_SECONDS &&
        midpoint <= target &&
        midpoint > start &&
        (latestMidpoint === undefined || midpoint > latestMidpoint)
      ) {
        latestMidpoint = midpoint;
      }
    }
    start = latestMidpoint ?? target;
    points.push({ seconds: start, noSilence: latestMidpoint === undefined });
  }
  return points;
}

/**
 * Extracts and optimizes lightweight 16kHz mono audio from a video or audio file.
 * Handles audio splitting if the file size exceeds the given limit.
 */
export async function extractAudio(
  mediaPath: string,
  ffmpegPath: string,
  splitLimits: TranscriberLimits,
  verbose = false,
  lang?: string | undefined,
): Promise<ExtractedAudioResult> {
  const m = getI18n(lang).ffmpeg;
  if (!fs.existsSync(mediaPath)) {
    throw new Error(m.mediaNotFound(mediaPath));
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vsub-"));
  try {
    const tempAudioFile = path.join(tempDir, "extracted.m4a");

    // Extract lightweight 16kHz mono audio at 48kbps
    const ffmpegArgs = [
      "-i",
      mediaPath,
      "-vn",
      "-ar",
      "16000",
      "-ac",
      "1",
      "-b:a",
      "48k",
      "-y",
      tempAudioFile,
    ];

    if (verbose) {
      console.error(`[ffmpeg] Executing command: ${ffmpegPath} ${ffmpegArgs.join(" ")}`);
    }

    await execa(ffmpegPath, ffmpegArgs);

    if (!fs.existsSync(tempAudioFile)) {
      throw new Error(m.extractNoOutput);
    }

    const stats = fs.statSync(tempAudioFile);
    const maxSizeBytes = splitLimits.maxFileBytes;

    const createdTempFiles: string[] = [tempAudioFile];

    let finalAudioPaths: string[] = [];
    let finalDurations: number[] | undefined;

    const shouldSplitBySize = stats.size > maxSizeBytes;
    let shouldSplitByDuration = false;
    let audioDuration: number | undefined;

    if (!shouldSplitBySize && splitLimits.maxChunkSeconds !== undefined) {
      try {
        audioDuration = await getMediaDurationInSeconds(tempAudioFile, ffmpegPath);
        shouldSplitByDuration = audioDuration <= 0 || audioDuration > splitLimits.maxChunkSeconds;
      } catch {
        audioDuration = 0;
        shouldSplitByDuration = true;
      }
    }

    if (!shouldSplitBySize && !shouldSplitByDuration) {
      finalAudioPaths = [tempAudioFile];
    } else {
      if (verbose) {
        if (shouldSplitBySize) {
          console.error(
            `[ffmpeg] Extracted audio exceeds 25MB threshold (${(stats.size / 1024 / 1024).toFixed(1)}MB). Splitting into segments of up to ${splitLimits.segmentSeconds}s at silences`,
          );
        } else {
          console.error(
            `[ffmpeg] Extracted audio is longer than ${splitLimits.maxChunkSeconds}s. Splitting into segments of up to ${splitLimits.segmentSeconds}s at silences`,
          );
        }
      }

      if (audioDuration === undefined) {
        audioDuration = await getMediaDurationInSeconds(tempAudioFile, ffmpegPath).catch(() => 0);
      }
      let splitPoints: AudioSplitPoint[] | undefined;
      if (audioDuration > 0) {
        try {
          const { stderr } = await execa(ffmpegPath, [
            "-hide_banner",
            "-nostats",
            "-i",
            tempAudioFile,
            "-af",
            `silencedetect=noise=${SILENCE_NOISE_DB}dB:d=${SILENCE_MIN_SECONDS}`,
            "-f",
            "null",
            "-",
          ]);
          splitPoints = planAudioSplitPoints(
            audioDuration,
            parseSilenceIntervals(stderr, audioDuration),
            splitLimits.segmentSeconds,
          );
        } catch {
          if (verbose) {
            console.error(
              "[ffmpeg] Falling back to fixed-length segments: silence detection failed.",
            );
          }
        }
      } else if (verbose) {
        console.error(
          "[ffmpeg] Falling back to fixed-length segments: audio duration is unavailable.",
        );
      }
      if (verbose && splitPoints !== undefined) {
        console.error(
          `[ffmpeg] Split points: ${splitPoints.map((point) => `${Number(point.seconds.toFixed(3))}s${point.noSilence ? " (no silence)" : ""}`).join(", ")}`,
        );
      }

      // Stream-copy segments using planned boundaries, or fixed lengths if planning failed.
      const segmentPattern = path.join(tempDir, "segment_%03d.m4a");
      const splitArgs = [
        "-i",
        tempAudioFile,
        "-f",
        "segment",
        ...(splitPoints === undefined
          ? ["-segment_time", String(splitLimits.segmentSeconds)]
          : ["-segment_times", splitPoints.map((point) => point.seconds.toFixed(3)).join(",")]),
        "-c",
        "copy",
        "-y",
        segmentPattern,
      ];

      // A short file split by size may have no internal boundaries.
      if (splitPoints?.length !== 0) await execa(ffmpegPath, splitArgs);

      const segments = fs
        .readdirSync(tempDir)
        .filter((f) => f.startsWith("segment_") && f.endsWith(".m4a"))
        .sort()
        .map((f) => path.join(tempDir, f));

      if (segments.length > 0) {
        finalAudioPaths = segments;
        createdTempFiles.push(...segments);

        // Accurately measure each segment's playback duration
        const segmentDurations: number[] = [];
        const boundaries =
          splitPoints === undefined
            ? undefined
            : [0, ...splitPoints.map((point) => point.seconds), audioDuration];
        for (const [index, segmentPath] of segments.entries()) {
          const start = boundaries?.[index];
          const end = boundaries?.[index + 1];
          const fallbackDuration =
            start !== undefined && end !== undefined ? end - start : splitLimits.segmentSeconds;
          try {
            const dur = await getMediaDurationInSeconds(segmentPath, ffmpegPath);
            segmentDurations.push(dur > 0 ? dur : fallbackDuration);
          } catch {
            segmentDurations.push(fallbackDuration);
          }
        }
        finalDurations = segmentDurations;
      } else {
        finalAudioPaths = [tempAudioFile];
      }
    }

    const cleanup = async () => {
      try {
        for (const file of createdTempFiles) {
          if (fs.existsSync(file)) {
            fs.unlinkSync(file);
          }
        }
        if (fs.existsSync(tempDir)) {
          fs.rmdirSync(tempDir);
        }
      } catch (_err) {
        // Ignore cleanup errors
      }
    };

    return {
      audioPaths: finalAudioPaths,
      durations: finalDurations,
      cleanup,
    };
  } catch (error) {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Preserve the original failure even when cleanup fails.
    }
    throw error;
  }
}

export const prepareAudio = extractAudio;

/**
 * Escapes a file path for safe usage as a filter option value inside an FFmpeg filtergraph.
 *
 * FFmpeg evaluates filter option values in two distinct escaping stages:
 * 1. Filter option level: `\`, `'`, and `:` are escaped with a backslash.
 * 2. Filtergraph level: the whole option value is wrapped in single quotes (`'...'`),
 *    where backslashes are treated as literal characters and single quotes inside are
 *    escaped by closing the quote, writing an escaped quote, and reopening (`'\''`).
 */
export function escapeFfmpegFilterPath(filePath: string): string {
  const optionEscaped = filePath.replace(/[\\':]/g, "\\$&");
  return `'${optionEscaped.replace(/'/g, "'\\''")}'`;
}

export type BurnPosition = "bottom" | "top" | "center";

export const BURN_POSITIONS: readonly BurnPosition[] = ["bottom", "top", "center"] as const;

export const FONT_SIZE_PRESETS: Record<string, number> = {
  small: 16,
  medium: 22,
  large: 30,
};

/**
 * `Alignment` values for FFmpeg's `force_style`.
 *
 * libass applies `force_style` overrides as-is, without the numpad conversion it
 * performs for `[V4+ Styles]` lines, so these use the legacy SSA numbering:
 * 1-3 = bottom (left/center/right), 5-7 = top, 9-11 = middle.
 * The ASS numpad values (8 = top, 5 = middle) would render middle-left / top-left.
 */
export const ALIGNMENT_MAP: Record<BurnPosition, number> = {
  bottom: 2,
  top: 6,
  center: 10,
};

/**
 * Validates and normalizes burn subtitle position ("bottom", "top", "center").
 */
export function parseBurnPosition(
  input?: string | undefined,
  lang?: string | undefined,
): BurnPosition | undefined {
  if (!input) return undefined;
  const normalized = input.trim().toLowerCase();
  if (normalized === "bottom" || normalized === "top" || normalized === "center") {
    return normalized;
  }
  const i18n = getI18n(lang);
  throw new Error(i18n.burn.invalidPosition(input));
}

/**
 * Validates and normalizes burn subtitle font size (small, medium, large, or positive number).
 */
export function parseBurnFontSize(
  input?: string | number | undefined,
  lang?: string | undefined,
): number | undefined {
  if (input === undefined || input === null || input === "") return undefined;
  if (typeof input === "number") {
    if (Number.isFinite(input) && input > 0) {
      return Math.round(input);
    }
    const i18n = getI18n(lang);
    throw new Error(i18n.burn.invalidFontSize(String(input)));
  }

  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return undefined;

  if (trimmed in FONT_SIZE_PRESETS) {
    return FONT_SIZE_PRESETS[trimmed];
  }

  const num = Number(trimmed);
  if (Number.isFinite(num) && num > 0) {
    return Math.round(num);
  }

  const i18n = getI18n(lang);
  throw new Error(i18n.burn.invalidFontSize(input));
}

export interface SubtitleFilterOptions {
  position?: BurnPosition | string | undefined;
  fontSize?: number | string | undefined;
  lang?: string | undefined;
}

/**
 * Builds the FFmpeg subtitles filter string, applying force_style if styling options are specified.
 */
export function buildSubtitlesFilter(
  subtitlePath: string,
  options?: SubtitleFilterOptions,
): string {
  const escapedSubPath = escapeFfmpegFilterPath(subtitlePath);
  const position = parseBurnPosition(options?.position, options?.lang);
  const fontSize = parseBurnFontSize(options?.fontSize, options?.lang);

  const forceStyles: string[] = [];
  if (position) {
    forceStyles.push(`Alignment=${ALIGNMENT_MAP[position]}`);
  }
  if (fontSize !== undefined) {
    forceStyles.push(`FontSize=${fontSize}`);
  }

  if (forceStyles.length > 0) {
    return `subtitles=${escapedSubPath}:force_style='${forceStyles.join(",")}'`;
  }
  return `subtitles=${escapedSubPath}`;
}

export interface BurnSubtitlesOptions {
  ffmpegPath?: string | undefined;
  verbose?: boolean | undefined;
  position?: BurnPosition | string | undefined;
  fontSize?: number | string | undefined;
  lang?: string | undefined;
  warn?: ((message: string) => void) | undefined;
}

/**
 * Burns subtitles directly into a video file using FFmpeg's subtitles filter.
 */
export async function burnSubtitlesToVideo(
  videoPath: string,
  subtitlePath: string,
  outputPath: string,
  options?: BurnSubtitlesOptions,
): Promise<string> {
  const ffmpegPath = options?.ffmpegPath ?? "ffmpeg";
  const verbose = Boolean(options?.verbose);
  const m = getI18n(options?.lang).ffmpeg;

  const resolvedVideo = path.resolve(videoPath);
  const resolvedSubtitle = path.resolve(subtitlePath);
  const resolvedOutput = path.resolve(outputPath);

  if (!fs.existsSync(resolvedVideo)) {
    throw new Error(m.videoNotFound(videoPath));
  }
  if (!isVideoFile(resolvedVideo)) {
    throw new Error(
      m.burnNotVideo(path.basename(videoPath), Array.from(SUPPORTED_VIDEO_EXTENSIONS).join(", ")),
    );
  }
  if (!fs.existsSync(resolvedSubtitle)) {
    throw new Error(m.subtitleNotFound(subtitlePath));
  }

  const outDir = path.dirname(resolvedOutput);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const filterString = buildSubtitlesFilter(resolvedSubtitle, {
    position: options?.position,
    fontSize: options?.fontSize,
    lang: options?.lang,
  });

  const extension = path.extname(resolvedOutput).toLowerCase();
  const keepCover = extension === ".mp4" || extension === ".m4v";
  const inputs = ["-i", resolvedVideo];
  const encodeArgs = ["-crf", "23", "-preset", "medium", "-c:a", "copy"];
  // Bound QuickTime chapter durations to the 32-bit range.
  const timescaleArgs = keepCover || extension === ".mov" ? ["-movie_timescale", "1000"] : [];
  const outputArgs = [...timescaleArgs, "-y", resolvedOutput];
  const ffmpegArgs = [
    ...inputs,
    // Attached pictures come from a second copy of the input: before FFmpeg 9, a negative
    // map on input 0 also disables "-map [v]" when the main video is stream 0.
    ...(keepCover ? inputs : []),
    "-filter_complex",
    `[0:V:0]${filterString}[v]`,
    "-map",
    "[v]",
    "-map",
    "0:a?",
    // Remove ordinary video streams from the direct mapping, keeping attached pictures.
    ...(keepCover ? ["-map", "1:v?", "-map", "-1:V", "-c:v", "copy"] : []),
    "-c:v:0",
    "libx264",
    "-pix_fmt:v:0",
    "yuv420p",
    ...encodeArgs,
    ...outputArgs,
  ];
  const retryArgs = [
    ...inputs,
    "-vf",
    filterString,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    ...encodeArgs,
    "-sn",
    ...outputArgs,
  ];

  if (verbose) {
    console.error(`[ffmpeg] Burning subtitles: ${ffmpegPath} ${ffmpegArgs.join(" ")}`);
  }

  let retried = false;
  try {
    try {
      await execa(ffmpegPath, ffmpegArgs);
    } catch (error) {
      if (verbose) {
        const detail = error instanceof Error ? error.message : String(error);
        console.error(`[ffmpeg] Burning with all the original tracks failed: ${detail}`);
        console.error(
          `[ffmpeg] Retrying with FFmpeg's default stream selection: ${ffmpegPath} ${retryArgs.join(" ")}`,
        );
      }
      await execa(ffmpegPath, retryArgs);
      retried = true;
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(m.burnFailed(detail));
  }

  if (!fs.existsSync(resolvedOutput)) {
    throw new Error(m.burnNoOutput(resolvedOutput));
  }

  if (retried) {
    const warn = options?.warn ?? console.error;
    warn(m.burnOriginalTracksWarning(path.basename(resolvedVideo), path.basename(resolvedOutput)));
  }

  return resolvedOutput;
}

export interface SubtitleTrackInput {
  path: string;
  language?: string | undefined;
  title?: string | undefined;
}

interface EmbedChapters {
  items: ChapterItem[];
  durationSeconds: number;
}

export interface EmbedSubtitlesOptions {
  ffmpegPath?: string | undefined;
  verbose?: boolean | undefined;
  lang?: string | undefined;
  warn?: ((message: string) => void) | undefined;
  chapters?: EmbedChapters | undefined;
}

/** Serializes chapter times and titles for the FFmpeg metadata demuxer. */
export function buildChaptersFfmetadata({ items, durationSeconds }: EmbedChapters): string {
  const lines = [";FFMETADATA1"];
  for (const [index, chapter] of items.entries()) {
    const end = items[index + 1]?.seconds ?? durationSeconds;
    const title = chapter.title.replace(/[\\=;#\n]/g, "\\$&");
    lines.push(
      "[CHAPTER]",
      "TIMEBASE=1/1000",
      `START=${Math.round(chapter.seconds * 1000)}`,
      `END=${Math.round(end * 1000)}`,
      `title=${title}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Supported container extensions and their corresponding subtitle codecs for soft subtitle embedding.
 */
export const CONTAINER_SUBTITLE_CODECS: Record<string, string> = {
  ".mp4": "mov_text",
  ".m4v": "mov_text",
  ".mov": "mov_text",
  ".mkv": "srt",
  ".webm": "webvtt",
};

/**
 * Returns true when the container of the given extension or path supports soft subtitle embedding.
 */
export function supportsSoftSubtitles(extOrPath: string): boolean {
  const ext = (path.extname(extOrPath) || extOrPath).toLowerCase();
  return Object.hasOwn(CONTAINER_SUBTITLE_CODECS, ext);
}

/**
 * Returns the comma-separated list of containers that support soft subtitle embedding.
 */
export function listSoftSubtitleContainers(): string {
  return Object.keys(CONTAINER_SUBTITLE_CODECS).join(", ");
}

/**
 * Resolves the appropriate subtitle codec for a given video file extension.
 * Throws an error if the container is not supported for soft subtitle embedding.
 */
export function resolveSubtitleCodec(extOrPath: string, lang?: string | undefined): string {
  const ext = (path.extname(extOrPath) || extOrPath).toLowerCase();
  const codec = CONTAINER_SUBTITLE_CODECS[ext];
  if (!codec) {
    const supported = Object.keys(CONTAINER_SUBTITLE_CODECS).join(", ");
    throw new Error(getI18n(lang).ffmpeg.unsupportedContainer(ext, supported));
  }
  return codec;
}

/**
 * Embeds soft subtitle tracks or chapters into a video container using FFmpeg stream copy.
 */
export async function embedSubtitlesToVideo(
  videoPath: string,
  subtitles: SubtitleTrackInput[],
  outputPath: string,
  options?: EmbedSubtitlesOptions,
): Promise<string> {
  const ffmpegPath = options?.ffmpegPath ?? "ffmpeg";
  const verbose = Boolean(options?.verbose);
  const m = getI18n(options?.lang).ffmpeg;
  const chapters = options?.chapters?.items.length ? options.chapters : undefined;

  const resolvedVideo = path.resolve(videoPath);
  const resolvedOutput = path.resolve(outputPath);

  if (!fs.existsSync(resolvedVideo)) {
    throw new Error(m.videoNotFound(videoPath));
  }
  if (!isVideoFile(resolvedVideo)) {
    throw new Error(
      m.embedNotVideo(path.basename(videoPath), Array.from(SUPPORTED_VIDEO_EXTENSIONS).join(", ")),
    );
  }
  if (!subtitles?.length && !chapters) {
    throw new Error(m.embedNoSubtitles);
  }

  // Validate that all subtitle files exist
  for (const sub of subtitles) {
    const resolvedSub = path.resolve(sub.path);
    if (!fs.existsSync(resolvedSub)) {
      throw new Error(m.subtitleNotFound(sub.path));
    }
  }

  const outDir = path.dirname(resolvedOutput);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const outExt = path.extname(resolvedOutput).toLowerCase();
  const subtitleCodec = resolveSubtitleCodec(outExt, options?.lang);

  const inputs: string[] = ["-i", resolvedVideo];

  // Add each subtitle file as an input
  for (const sub of subtitles) {
    inputs.push("-i", path.resolve(sub.path));
  }

  // Map video and optional audio streams from primary input
  const maps = ["-map", "0:v", "-map", "0:a?"];

  // Map each subtitle stream (input 1, 2, ...)
  for (let i = 0; i < subtitles.length; i++) {
    maps.push("-map", `${i + 1}:s`);
  }

  const originalMaps = ["-map", "0:s?"];
  if (outExt === ".mkv") originalMaps.push("-map", "0:t?");
  const inExt = path.extname(resolvedVideo).toLowerCase();
  const originalCodec = CONTAINER_SUBTITLE_CODECS[inExt] === subtitleCodec ? "copy" : subtitleCodec;
  const avCodecs = ["-c:v", "copy", "-c:a", "copy"];
  const newTrackCodecs = subtitles.flatMap((_, i) => [`-c:s:${i}`, subtitleCodec]);
  // Bound the MP4-family movie timescale so QuickTime chapter durations fit in 32 bits.
  const outputArgs = subtitleCodec === "mov_text" ? ["-movie_timescale", "1000"] : [];

  // Set language and title metadata for each subtitle stream
  for (let i = 0; i < subtitles.length; i++) {
    const sub = subtitles[i];
    if (!sub) {
      continue;
    }
    if (sub.language) {
      const iso6392 = toIso6392(sub.language);
      outputArgs.push(`-metadata:s:s:${i}`, `language=${iso6392}`);
    }
    const title = sub.title || (sub.language ? getLanguageDisplayName(sub.language) : undefined);
    if (title) {
      outputArgs.push(`-metadata:s:s:${i}`, `title=${title}`);
    }
  }

  outputArgs.push("-y", resolvedOutput);
  let retried = false;
  let metadataDir: string | undefined;
  try {
    if (chapters) {
      metadataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vsub-chapters-"));
      const metadataPath = path.join(metadataDir, "chapters.ffmeta");
      fs.writeFileSync(metadataPath, buildChaptersFfmetadata(chapters), "utf8");
      inputs.push("-i", metadataPath);
      maps.push("-map_chapters", String(subtitles.length + 1));
    }
    const ffmpegArgs = [
      ...inputs,
      ...maps,
      ...originalMaps,
      ...avCodecs,
      "-c:s",
      originalCodec,
      ...newTrackCodecs,
      ...outputArgs,
    ];
    if (verbose) {
      console.error(`[ffmpeg] Embedding soft subtitles: ${ffmpegPath} ${ffmpegArgs.join(" ")}`);
    }
    try {
      await execa(ffmpegPath, ffmpegArgs);
    } catch (error) {
      const retryArgs = [...inputs, ...maps, ...avCodecs, "-c:s", subtitleCodec, ...outputArgs];
      if (verbose) {
        const detail = error instanceof Error ? error.message : String(error);
        console.error(`[ffmpeg] Embedding with the original subtitle tracks failed: ${detail}`);
        console.error(
          `[ffmpeg] Retrying without the original subtitle tracks: ${ffmpegPath} ${retryArgs.join(" ")}`,
        );
      }
      try {
        await execa(ffmpegPath, retryArgs);
        retried = true;
      } catch (retryError) {
        const detail = retryError instanceof Error ? retryError.message : String(retryError);
        throw new Error(m.embedFailed(detail));
      }
    }
  } finally {
    if (metadataDir) fs.rmSync(metadataDir, { recursive: true, force: true });
  }

  if (!fs.existsSync(resolvedOutput)) {
    throw new Error(m.embedNoOutput(resolvedOutput));
  }

  if (retried) {
    const warn = options?.warn ?? console.error;
    warn(m.embedOriginalTracksWarning(path.basename(resolvedVideo), path.basename(resolvedOutput)));
  }

  return resolvedOutput;
}
