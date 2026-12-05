import { execa } from "execa";
import { resolveFfprobePath } from "../ffmpeg.js";

const ffprobe = resolveFfprobePath("ffmpeg");

export async function isAvailable(executable: string): Promise<boolean> {
  try {
    await execa(executable, ["-version"]);
    return true;
  } catch {
    return false;
  }
}

export async function canProbeVideo(): Promise<boolean> {
  return isAvailable(ffprobe);
}

export interface ProbeResult {
  streams: Array<{
    codec_type: string;
    codec_name: string;
    tags?: { language?: string; title?: string; filename?: string; mimetype?: string };
    disposition: { default: number; attached_pic: number };
  }>;
  chapters: Array<{ start_time: string; end_time: string; tags: { title: string } }>;
  format: { duration: string; tags?: { title?: string } };
}

export async function probe(file: string): Promise<ProbeResult> {
  const { stdout } = await execa(ffprobe, [
    "-v",
    "error",
    "-show_streams",
    "-show_chapters",
    "-show_format",
    "-of",
    "json",
    file,
  ]);
  return JSON.parse(stdout) as ProbeResult;
}

export function chapterTimes({ chapters }: ProbeResult) {
  return chapters.map((chapter) => [
    Math.round(Number(chapter.start_time) * 1000),
    Math.round(Number(chapter.end_time) * 1000),
    chapter.tags.title,
  ]);
}
