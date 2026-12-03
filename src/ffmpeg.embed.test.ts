import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { embedSubtitlesToVideo, resolveFfprobePath } from "./ffmpeg.js";
import { REAL_PROCESS_TEST_TIMEOUT_MS } from "./test-support/real-process-timeout.js";

const ffmpeg = "ffmpeg";
const ffprobe = resolveFfprobePath(ffmpeg);

async function isAvailable(executable: string): Promise<boolean> {
  try {
    await execa(executable, ["-version"]);
    return true;
  } catch {
    return false;
  }
}

const toolsAvailable = (await Promise.all([isAvailable(ffmpeg), isAvailable(ffprobe)])).every(
  Boolean,
);

interface ProbeResult {
  streams: Array<{
    codec_type: string;
    codec_name: string;
    tags?: { language?: string; title?: string; filename?: string; mimetype?: string };
    disposition: { default: number };
  }>;
  chapters: unknown[];
  format: { tags?: { title?: string } };
}

describe.skipIf(!toolsAvailable)("embedding with real ffmpeg", () => {
  let tempDir: string | undefined;

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vsub-embed-"));
    const cwd = tempDir;
    const srt = "1\n00:00:00,000 --> 00:00:00,500\nTest subtitle\n";
    fs.writeFileSync(path.join(cwd, "sub.ja.srt"), srt);
    fs.writeFileSync(path.join(cwd, "original.zh.srt"), srt);
    fs.writeFileSync(
      path.join(cwd, "original.en.ass"),
      [
        "[Script Info]",
        "ScriptType: v4.00+",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
        "Dialogue: 0,0:00:00.00,0:00:00.50,Default,,0,0,0,,Test subtitle",
        "",
      ].join("\n"),
    );
    fs.writeFileSync(path.join(cwd, "dummy.ttf"), "dummy font");
    fs.writeFileSync(
      path.join(cwd, "chapters.ffmeta"),
      [
        ";FFMETADATA1",
        "title=Sample video",
        "[CHAPTER]",
        "TIMEBASE=1/1000",
        "START=0",
        "END=1000",
        "title=Part one",
        "[CHAPTER]",
        "TIMEBASE=1/1000",
        "START=1000",
        "END=2000",
        "title=Part two",
        "",
      ].join("\n"),
    );

    await execa(
      ffmpeg,
      [
        "-f",
        "lavfi",
        "-i",
        "color=s=64x64:d=2:r=10",
        "-f",
        "lavfi",
        "-i",
        "sine=duration=2",
        "-c:v",
        "mpeg4",
        "-c:a",
        "aac",
        "plain.mp4",
      ],
      { cwd },
    );
    const videoAndAudio = ["-map", "0:v", "-map", "0:a", "-c:v", "copy", "-c:a", "copy"];
    await execa(
      ffmpeg,
      [
        "-i",
        "plain.mp4",
        "-i",
        "original.zh.srt",
        "-i",
        "chapters.ffmeta",
        ...videoAndAudio,
        "-map",
        "1:s",
        "-c:s",
        "mov_text",
        "-metadata:s:s:0",
        "language=chi",
        "-map_metadata",
        "2",
        "-map_chapters",
        "2",
        "video.mp4",
      ],
      { cwd },
    );
    await execa(
      ffmpeg,
      [
        "-i",
        "plain.mp4",
        "-i",
        "original.zh.srt",
        "-i",
        "original.en.ass",
        ...videoAndAudio,
        "-map",
        "1:s",
        "-map",
        "2:s",
        "-c:s",
        "copy",
        "-metadata:s:s:0",
        "language=chi",
        "-metadata:s:s:1",
        "language=eng",
        "-disposition:s:0",
        "default",
        "-disposition:s:1",
        "0",
        "-attach",
        "dummy.ttf",
        "-metadata:s:t:0",
        "mimetype=application/x-truetype-font",
        "video.mkv",
      ],
      { cwd },
    );
  }, REAL_PROCESS_TEST_TIMEOUT_MS);

  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function embedAndProbe(input: string, output: string): Promise<ProbeResult> {
    if (!tempDir) throw new Error("Missing fixture directory");
    const warn = vi.fn();
    const outputPath = await embedSubtitlesToVideo(
      path.join(tempDir, input),
      [{ path: path.join(tempDir, "sub.ja.srt"), language: "ja" }],
      path.join(tempDir, output),
      { ffmpegPath: ffmpeg, lang: "en", warn },
    );
    expect(warn).not.toHaveBeenCalled();
    const { stdout } = await execa(ffprobe, [
      "-v",
      "error",
      "-show_streams",
      "-show_chapters",
      "-show_format",
      "-of",
      "json",
      outputPath,
    ]);
    return JSON.parse(stdout) as ProbeResult;
  }

  function subtitleStreams({ streams }: ProbeResult) {
    return streams.filter((stream) => stream.codec_type === "subtitle");
  }

  it(
    "keeps the original MP4 subtitle after the new track along with chapters and title",
    async () => {
      const output = await embedAndProbe("video.mp4", "out.mp4");
      expect(subtitleStreams(output).map((stream) => stream.tags?.language)).toEqual([
        "jpn",
        "chi",
      ]);
      expect(output.chapters).toHaveLength(2);
      expect(output.format.tags?.title).toBe("Sample video");
    },
    REAL_PROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "copies MKV subtitles, default disposition and font attachments",
    async () => {
      const output = await embedAndProbe("video.mkv", "out.mkv");
      expect(
        subtitleStreams(output).map((stream) => [
          stream.tags?.language,
          stream.codec_name,
          stream.disposition.default,
        ]),
      ).toEqual([
        ["jpn", "subrip", 0],
        ["chi", "subrip", 1],
        ["eng", "ass", 0],
      ]);
      expect(output.streams.filter((stream) => stream.codec_type === "attachment")).toEqual([
        expect.objectContaining({
          tags: expect.objectContaining({
            filename: "dummy.ttf",
            mimetype: "application/x-truetype-font",
          }),
        }),
      ]);
    },
    REAL_PROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "converts MKV subtitles when embedding into MP4",
    async () => {
      const output = await embedAndProbe("video.mkv", "converted.mp4");
      expect(
        subtitleStreams(output).map((stream) => [stream.tags?.language, stream.codec_name]),
      ).toEqual([
        ["jpn", "mov_text"],
        ["chi", "mov_text"],
        ["eng", "mov_text"],
      ]);
    },
    REAL_PROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "embeds a single track into an MP4 without subtitles",
    async () => {
      const output = await embedAndProbe("plain.mp4", "plain.embedded.mp4");
      expect(subtitleStreams(output).map((stream) => stream.tags?.language)).toEqual(["jpn"]);
    },
    REAL_PROCESS_TEST_TIMEOUT_MS,
  );
});
