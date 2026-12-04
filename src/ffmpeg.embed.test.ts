import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type EmbedSubtitlesOptions, embedSubtitlesToVideo, resolveFfprobePath } from "./ffmpeg.js";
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
  chapters: Array<{ start_time: string; end_time: string; tags: { title: string } }>;
  format: { duration: string; tags?: { title?: string } };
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

    const starts = [0, 60_000, 125_000, 130_000];
    const metadata = [";FFMETADATA1", "title=Long sample video"];
    for (const [index, title] of ["Part A", "Part B", "Part C"].entries()) {
      metadata.push(
        "[CHAPTER]",
        "TIMEBASE=1/1000",
        `START=${starts[index]}`,
        `END=${starts[index + 1]}`,
        `title=${title}`,
      );
    }
    fs.writeFileSync(path.join(cwd, "long.ffmeta"), `${metadata.join("\n")}\n`);
    await execa(
      ffmpeg,
      [
        "-f",
        "lavfi",
        "-i",
        "color=s=32x32:d=130:r=1",
        "-f",
        "lavfi",
        "-i",
        "sine=duration=130:sample_rate=44100",
        "-i",
        "long.ffmeta",
        "-map",
        "0:v",
        "-map",
        "1:a",
        "-map_metadata",
        "2",
        "-map_chapters",
        "2",
        "-c:v",
        "mpeg4",
        "-c:a",
        "aac",
        "-video_track_timescale",
        "30001",
        "-movie_timescale",
        "1000",
        "long.mp4",
      ],
      { cwd },
    );
    await execa(
      ffmpeg,
      [
        "-i",
        "long.mp4",
        ...videoAndAudio,
        "-video_track_timescale",
        "90000",
        "-movie_timescale",
        "1000",
        "long-90k.mp4",
      ],
      { cwd },
    );
  }, REAL_PROCESS_TEST_TIMEOUT_MS);

  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function embedAndProbe(
    input: string,
    output: string,
    options?: EmbedSubtitlesOptions,
    addSubtitle = true,
  ): Promise<ProbeResult> {
    if (!tempDir) throw new Error("Missing fixture directory");
    const warn = vi.fn();
    const outputPath = await embedSubtitlesToVideo(
      path.join(tempDir, input),
      addSubtitle ? [{ path: path.join(tempDir, "sub.ja.srt"), language: "ja" }] : [],
      path.join(tempDir, output),
      { ffmpegPath: ffmpeg, lang: "en", warn, ...options },
    );
    expect(warn).not.toHaveBeenCalled();
    return probe(outputPath);
  }

  async function probe(file: string): Promise<ProbeResult> {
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

  function subtitleStreams({ streams }: ProbeResult) {
    return streams.filter((stream) => stream.codec_type === "subtitle");
  }

  function chapterTimes({ chapters }: ProbeResult) {
    return chapters.map((chapter) => [
      Math.round(Number(chapter.start_time) * 1000),
      Math.round(Number(chapter.end_time) * 1000),
      chapter.tags.title,
    ]);
  }

  const quickTimeChapterTrack = expect.objectContaining({
    codec_type: "data",
    codec_name: "bin_data",
  });

  it.each(["long.mp4", "long-90k.mp4"])(
    "preserves the QuickTime chapter track in %s beyond 121.7 seconds",
    async (file) => {
      if (!tempDir) throw new Error("Missing fixture directory");
      const input = await probe(path.join(tempDir, file));
      expect(chapterTimes(input)).toEqual([
        [0, 60_000, "Part A"],
        [60_000, 125_000, "Part B"],
        [125_000, 130_000, "Part C"],
      ]);
      const output = await embedAndProbe(file, `embedded-${file}`);
      expect(chapterTimes(output)).toEqual(chapterTimes(input));
      expect(output.streams).toContainEqual(quickTimeChapterTrack);
    },
    REAL_PROCESS_TEST_TIMEOUT_MS,
  );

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

  it.each([
    { output: "chapters.mp4", addSubtitle: false },
    { output: "chapters.mkv", addSubtitle: false },
    { output: "combined.mp4", addSubtitle: true },
  ])(
    "replaces long chapters in $output",
    async ({ output, addSubtitle }) => {
      if (!tempDir) throw new Error("Missing fixture directory");
      const durationSeconds = Number((await probe(path.join(tempDir, "long.mp4"))).format.duration);
      const items = [
        { seconds: 0, timestamp: "00:00", title: "Introduction" },
        { seconds: 30, timestamp: "00:30", title: "a=b;c#d\\e" },
        { seconds: 125, timestamp: "02:05", title: "Finale" },
      ];
      const result = await embedAndProbe(
        "long.mp4",
        output,
        { chapters: { items, durationSeconds } },
        addSubtitle,
      );
      expect(chapterTimes(result)).toEqual([
        [0, 30_000, "Introduction"],
        [30_000, 125_000, "a=b;c#d\\e"],
        [125_000, Math.round(durationSeconds * 1000), "Finale"],
      ]);
      expect(subtitleStreams(result)).toHaveLength(addSubtitle ? 1 : 0);
      expect(result.format.tags?.title).toBe("Long sample video");
      if (output.endsWith(".mp4")) expect(result.streams).toContainEqual(quickTimeChapterTrack);
    },
    REAL_PROCESS_TEST_TIMEOUT_MS,
  );
});
