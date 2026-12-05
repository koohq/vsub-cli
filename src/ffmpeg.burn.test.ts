import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { burnSubtitlesToVideo } from "./ffmpeg.js";
import { canProbeVideo, chapterTimes, isAvailable, probe } from "./test-support/ffprobe.js";
import { REAL_PROCESS_TEST_TIMEOUT_MS } from "./test-support/real-process-timeout.js";

const ffmpeg = "ffmpeg";

async function canBurnVideo(): Promise<boolean> {
  if (!(await isAvailable(ffmpeg))) return false;
  try {
    const [filters, encoders] = await Promise.all([
      execa(ffmpeg, ["-hide_banner", "-filters"]),
      execa(ffmpeg, ["-hide_banner", "-encoders"]),
    ]);
    return /\bsubtitles\b/.test(filters.stdout) && /\blibx264\b/.test(encoders.stdout);
  } catch {
    return false;
  }
}

const toolsAvailable = (await Promise.all([canBurnVideo(), canProbeVideo()])).every(Boolean);

describe.skipIf(!toolsAvailable)("burning with real ffmpeg", () => {
  let tempDir: string | undefined;
  const title = "Sample video";
  const chapterTitles = ["Part A", "Part B", "Part C"];
  const warn = vi.fn();

  async function createSource(extension: "mp4" | "mkv", times: readonly number[]) {
    const mp4 = extension === "mp4";
    const duration = times.at(-1);
    if (duration === undefined || !tempDir)
      throw new Error("Missing fixture duration or directory");
    const metadata = [
      ";FFMETADATA1",
      `title=${title}`,
      ...chapterTitles.flatMap((name, index) => [
        "[CHAPTER]",
        "TIMEBASE=1/1000",
        `START=${times[index]}`,
        `END=${times[index + 1]}`,
        `title=${name}`,
      ]),
    ];
    const metadataFile = `chapters-${extension}.ffmeta`;
    fs.writeFileSync(path.join(tempDir, metadataFile), `${metadata.join("\n")}\n`);
    const seconds = duration / 1000;
    await execa(
      ffmpeg,
      [
        "-f",
        "lavfi",
        "-i",
        `color=s=160x120:d=${seconds}:r=5`,
        "-f",
        "lavfi",
        "-i",
        `sine=duration=${seconds}:sample_rate=88200`,
        "-f",
        "lavfi",
        "-i",
        `sine=duration=${seconds}:sample_rate=64000`,
        "-i",
        "sub.ja.srt",
        "-i",
        "original.ass",
        "-i",
        metadataFile,
        ...(mp4 ? ["-i", "cover.jpg"] : []),
        "-map",
        "0:v",
        "-map",
        "1:a",
        "-map",
        "2:a",
        "-map",
        "3:s",
        "-map",
        "4:s",
        "-map_metadata",
        "5",
        "-map_chapters",
        "5",
        "-c:v:0",
        "libx264",
        "-threads:v:0",
        "2",
        "-pix_fmt:v:0",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "32k",
        "-c:s",
        mp4 ? "mov_text" : "copy",
        "-metadata:s:a:0",
        "language=jpn",
        "-metadata:s:a:1",
        "language=eng",
        "-metadata:s:s:0",
        "language=chi",
        "-metadata:s:s:1",
        "language=eng",
        "-disposition:s:0",
        "default",
        "-disposition:s:1",
        "0",
        ...(mp4
          ? [
              "-map",
              "6:v",
              "-c:v:1",
              "copy",
              "-disposition:v:1",
              "attached_pic",
              "-movie_timescale",
              "1000",
            ]
          : [
              "-attach",
              "dummy.ttf",
              "-metadata:s:t:0",
              "mimetype=application/x-truetype-font",
              "-attach",
              "cover.jpg",
              "-metadata:s:t:1",
              "mimetype=image/jpeg",
            ]),
        `video.${extension}`,
      ],
      { cwd: tempDir },
    );
  }

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vsub-burn-"));
    const cwd = tempDir;
    fs.writeFileSync(
      path.join(cwd, "sub.ja.srt"),
      "1\n00:00:00,000 --> 00:00:00,500\nTest subtitle\n",
    );
    fs.writeFileSync(
      path.join(cwd, "original.ass"),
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
    await execa(
      ffmpeg,
      [
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=64x64",
        "-frames:v",
        "1",
        "-c:v",
        "mjpeg",
        "-threads:v",
        "1",
        "-update",
        "1",
        "cover.jpg",
      ],
      { cwd },
    );
    await createSource("mp4", [0, 60_000, 160_000, 170_000]);
    await createSource("mkv", [0, 1_000, 2_000, 3_000]);
    await execa(
      ffmpeg,
      [
        "-i",
        "video.mkv",
        "-map",
        "0:V:0",
        "-map",
        "0:a",
        "-c",
        "copy",
        "-c:a:1",
        "wmav2",
        "-ar:a:1",
        "44100",
        "wma.mkv",
      ],
      { cwd },
    );
  }, REAL_PROCESS_TEST_TIMEOUT_MS);

  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function burnAndProbe(file: string, output: string) {
    if (!tempDir) throw new Error("Missing fixture directory");
    warn.mockClear();
    const source = path.join(tempDir, file);
    const result = await burnSubtitlesToVideo(
      source,
      path.join(tempDir, "sub.ja.srt"),
      path.join(tempDir, output),
      { ffmpegPath: ffmpeg, lang: "en", warn },
    );
    return probe(result);
  }

  it.each([
    { source: "video.mp4", output: "mp4-source.mp4", covers: true, long: true },
    { source: "video.mp4", output: "mp4-source.mkv", covers: false, long: true },
    { source: "video.mkv", output: "mkv-source.mp4", covers: true, long: false },
    { source: "video.mkv", output: "mkv-source.mkv", covers: false, long: false },
  ])(
    "keeps the supported streams and chapters from $source in $output",
    async ({ source, output, covers, long }) => {
      if (!tempDir) throw new Error("Missing fixture directory");
      const result = await burnAndProbe(source, output);
      const audio = result.streams.filter((stream) => stream.codec_type === "audio");
      expect(audio.map((stream) => [stream.codec_name, stream.tags?.language])).toEqual([
        ["aac", "jpn"],
        ["aac", "eng"],
      ]);
      const video = result.streams.filter((stream) => stream.codec_type === "video");
      expect(video.map((stream) => [stream.codec_name, stream.disposition.attached_pic])).toEqual(
        covers
          ? [
              ["h264", 0],
              ["mjpeg", 1],
            ]
          : [["h264", 0]],
      );
      expect(
        result.streams.some((stream) => ["subtitle", "attachment"].includes(stream.codec_type)),
      ).toBe(false);
      if (long && covers) {
        const input = await probe(path.join(tempDir, source));
        expect(chapterTimes(input)).toEqual([
          [0, 60_000, "Part A"],
          [60_000, 160_000, "Part B"],
          [160_000, 170_000, "Part C"],
        ]);
        expect(chapterTimes(result)).toEqual(chapterTimes(input));
        expect(result.streams).toContainEqual(
          expect.objectContaining({
            codec_type: "data",
            codec_name: "bin_data",
          }),
        );
      } else {
        expect(result.chapters.map((chapter) => chapter.tags.title)).toEqual(chapterTitles);
      }
      expect(result.format.tags?.title).toBe(title);
      expect(warn).not.toHaveBeenCalled();
    },
    REAL_PROCESS_TEST_TIMEOUT_MS,
  );

  it(
    "falls back to AAC when the second audio stream cannot be copied to MP4",
    async () => {
      const { streams } = await burnAndProbe("wma.mkv", "wma-source.mp4");
      expect(warn).toHaveBeenCalledTimes(1);
      expect(streams.filter((stream) => stream.codec_type === "video")).toHaveLength(1);
      expect(streams.filter((stream) => stream.codec_type === "audio")).toEqual([
        expect.objectContaining({ codec_name: "aac" }),
      ]);
    },
    REAL_PROCESS_TEST_TIMEOUT_MS,
  );
});
