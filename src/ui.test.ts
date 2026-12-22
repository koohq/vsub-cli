import { stripVTControlCharacters } from "node:util";
import { describe, expect, it, vi } from "vitest";
import {
  createSpinner,
  displayWidth,
  formatBatchSummaryBox,
  formatDuration,
  formatFileSize,
  formatSummaryBox,
  padEndToWidth,
  showSpinnerNotice,
} from "./ui.js";

describe("ui module", () => {
  it.each(["en", "ja"] as const)("shows keyterms counts right after Whisper Hint in %s", (lang) => {
    const data = { durationMs: 0, entriesCount: 1, outputFiles: [] };
    const rows = stripVTControlCharacters(
      formatSummaryBox(
        { ...data, whisperPrompt: "Term A", keytermsCount: 12, speakersCount: 2 },
        lang,
      ),
    ).split("\n");
    const whisperIndex = rows.findIndex((row) =>
      row.includes(lang === "ja" ? "認識ヒント" : "Whisper Hint"),
    );
    expect(rows[whisperIndex + 1]).toContain(lang === "ja" ? "keyterms" : "Keyterms");
    expect(rows[whisperIndex + 1]).toContain(lang === "ja" ? "12 語" : "12 terms");
    expect(rows[whisperIndex + 2]).toContain(lang === "ja" ? "話者" : "Speakers");
    expect(formatSummaryBox(data, lang)).not.toMatch(/keyterms/i);
    expect(formatSummaryBox({ ...data, keytermsCount: 0 }, lang)).not.toMatch(/keyterms/i);
  });

  it.each(["en", "ja"] as const)("shows speaker counts only when present in %s", (lang) => {
    const data = { durationMs: 0, entriesCount: 1, outputFiles: [] };
    const box = stripVTControlCharacters(formatSummaryBox({ ...data, speakersCount: 2 }, lang));
    expect(box).toContain(lang === "ja" ? "話者" : "Speakers");
    expect(box).toContain(lang === "ja" ? "ラベル 2 個" : "2 labels");
    expect(formatSummaryBox(data, lang)).not.toContain(lang === "ja" ? "話者" : "Speakers");
  });
  it.each([
    ["abc", 3],
    ["処理", 4],
    ["🎬", 2],
    ["ℹ️", 1],
    ["A処理🎬ℹ️e\u0301\u200b\u200c\u200d", 9],
    ["", 0],
  ])("counts the display width of %s as %i", (text, width) => {
    expect(displayWidth(text)).toBe(width);
  });

  it("pads Japanese text to the requested display width without truncating", () => {
    expect(padEndToWidth("処理", 7)).toBe("処理   ");
    expect(displayWidth(padEndToWidth("処理", 7))).toBe(7);
    expect(padEndToWidth("処理", 4)).toBe("処理");
    expect(padEndToWidth("処理", 2)).toBe("処理");
  });

  function expectAlignedBox(box: string) {
    const lines = stripVTControlCharacters(box).split("\n");
    expect.soft(displayWidth(lines[1] ?? "")).toBe(displayWidth(lines[0] ?? ""));
    const columns = lines
      .filter((line) => line.includes(":"))
      .map((line) => displayWidth(line.slice(0, line.indexOf(":"))));
    expect(columns.length).toBeGreaterThan(1);
    expect(new Set(columns).size).toBe(1);
  }

  it("aligns the Japanese summary heading and label columns", () => {
    expectAlignedBox(
      formatSummaryBox(
        {
          mediaFile: "sample.mp4",
          durationMs: 1000,
          detectedLanguage: "en",
          targetLanguage: "ja",
          sttModel: "test-model",
          entriesCount: 2,
          outputFiles: [],
        },
        "ja",
      ),
    );
  });

  it("aligns the Japanese batch heading and label columns", () => {
    expectAlignedBox(
      formatBatchSummaryBox(
        {
          totalFiles: 2,
          succeededCount: 1,
          failedCount: 1,
          totalDurationMs: 1000,
          items: [],
        },
        "ja",
      ),
    );
  });

  it("uses one space before the transcription cache badge", () => {
    const summary = stripVTControlCharacters(
      formatSummaryBox(
        {
          mediaFile: "sample.mp4",
          durationMs: 1000,
          sttProvider: "openrouter",
          sttModel: "test-model",
          cacheStatus: { transcriptionHit: true },
          entriesCount: 2,
          outputFiles: [],
        },
        "en",
      ),
    );
    expect(summary).toContain("OpenRouter (test-model) [Cached ⚡]");
  });

  describe("formatDuration", () => {
    it("should format milliseconds", () => {
      expect(formatDuration(450)).toBe("450ms");
      expect(formatDuration(0)).toBe("0ms");
    });

    it("should format seconds", () => {
      expect(formatDuration(1500)).toBe("1.5s");
      expect(formatDuration(59900)).toBe("59.9s");
    });

    it("should format minutes and seconds", () => {
      expect(formatDuration(65000)).toBe("1m 5s");
      expect(formatDuration(130000)).toBe("2m 10s");
    });

    it("should format hours, minutes, and seconds", () => {
      expect(formatDuration(3665000)).toBe("1h 1m 5s");
    });
  });

  describe("formatFileSize", () => {
    it("should format bytes", () => {
      expect(formatFileSize(500)).toBe("500 B");
    });

    it("should format kilobytes", () => {
      expect(formatFileSize(2048)).toBe("2.0 KB");
      expect(formatFileSize(15360)).toBe("15.0 KB");
    });

    it("should format megabytes", () => {
      expect(formatFileSize(5 * 1024 * 1024)).toBe("5.0 MB");
      expect(formatFileSize(2.5 * 1024 * 1024)).toBe("2.5 MB");
    });
  });

  describe("formatSummaryBox", () => {
    it.each([
      {
        lang: "en",
        subtitle: "Subtitle Lines",
        lines: "1 lines",
        chapter: "Chapters",
        count: "2 chapter(s)",
      },
      { lang: "ja", subtitle: "字幕行数", lines: "1 行", chapter: "チャプター数", count: "2 件" },
    ] as const)(
      "shows the supplied subtitle and chapter counts in $lang",
      ({ lang, subtitle, lines, chapter, count }) => {
        const data = { durationMs: 0, outputFiles: [] };
        const rows = (counts: { entriesCount?: number; chaptersCount?: number }) =>
          stripVTControlCharacters(formatSummaryBox({ ...data, ...counts }, lang)).split("\n");
        const combined = rows({ entriesCount: 1, chaptersCount: 2 });
        const subtitleRow = combined.findIndex((row) => row.includes(subtitle));
        expect(combined[subtitleRow]).toContain(lines);
        expect(combined[subtitleRow + 1]).toContain(chapter);
        expect(combined[subtitleRow + 1]).toContain(count);
        const chaptersOnly = rows({ chaptersCount: 2 }).join("\n");
        expect(chaptersOnly).toContain(count);
        expect(chaptersOnly).not.toContain(subtitle);
        const subtitlesOnly = rows({ entriesCount: 1 }).join("\n");
        expect(subtitlesOnly).toContain(lines);
        expect(subtitlesOnly).not.toContain(chapter);
      },
    );

    it("should format summary box in English by default", () => {
      const summary = formatSummaryBox({
        videoFile: "test-video.mp4",
        durationMs: 12500,
        audioSegmentsCount: 1,
        audioTotalBytes: 3.5 * 1024 * 1024,
        detectedLanguage: "ja",
        targetLanguage: "en",
        entriesCount: 50,
        outputFiles: ["/path/to/test-video.en.srt"],
        skippedTranslation: false,
      });

      expect(summary).toContain("vsub-cli Processing Summary");
      expect(summary).toContain("test-video.mp4");
      expect(summary).toContain("12.5s");
      expect(summary).toContain("JA");
      expect(summary).toContain("EN");
      expect(summary).toContain("50 lines");
      expect(summary).toContain("/path/to/test-video.en.srt");
    });

    it("should include video title, duration, languages and output files in Japanese when lang is ja", () => {
      const summary = formatSummaryBox(
        {
          videoFile: "test-video.mp4",
          durationMs: 12500,
          audioSegmentsCount: 1,
          audioTotalBytes: 3.5 * 1024 * 1024,
          detectedLanguage: "ja",
          targetLanguage: "en",
          entriesCount: 50,
          outputFiles: ["/path/to/test-video.en.srt"],
          skippedTranslation: false,
        },
        "ja",
      );

      expect(summary).toContain("vsub-cli 処理サマリー");
      expect(summary).toContain("test-video.mp4");
      expect(summary).toContain("12.5s");
      expect(summary).toContain("JA");
      expect(summary).toContain("EN");
      expect(summary).toContain("50 行");
      expect(summary).toContain("/path/to/test-video.en.srt");
    });

    it("should format summary box correctly for audio input in Japanese", () => {
      const summary = formatSummaryBox(
        {
          mediaFile: "podcast.mp3",
          mediaType: "audio",
          durationMs: 8200,
          audioSegmentsCount: 1,
          audioTotalBytes: 1.2 * 1024 * 1024,
          detectedLanguage: "en",
          targetLanguage: "ja",
          entriesCount: 30,
          outputFiles: ["/path/to/podcast.ja.srt"],
        },
        "ja",
      );

      expect(summary).toContain("対象音声");
      expect(summary).toContain("podcast.mp3");
      expect(summary).toContain("音声最適化");
      expect(summary).toContain("8.2s");
      expect(summary).toContain("EN");
      expect(summary).toContain("JA");
      expect(summary).toContain("30 行");
      expect(summary).toContain("/path/to/podcast.ja.srt");
    });

    it("should format summary box correctly for subtitle input in Japanese", () => {
      const summary = formatSummaryBox(
        {
          mediaFile: "captions.srt",
          mediaType: "subtitle",
          durationMs: 3400,
          targetLanguage: "en",
          entriesCount: 45,
          outputFiles: ["/path/to/captions.en.srt"],
        },
        "ja",
      );

      expect(summary).toContain("対象字幕");
      expect(summary).toContain("captions.srt");
      expect(summary).toContain("3.4s");
      expect(summary).toContain("EN");
      expect(summary).toContain("45 行");
      expect(summary).toContain("/path/to/captions.en.srt");
    });

    it("should indicate when translation was skipped", () => {
      const summary = formatSummaryBox(
        {
          videoFile: "speech.mp4",
          durationMs: 4000,
          detectedLanguage: "ja",
          targetLanguage: "ja",
          entriesCount: 20,
          outputFiles: ["/path/to/speech.ja.srt"],
          skippedTranslation: true,
        },
        "ja",
      );

      expect(summary).toContain("スキップ");
    });

    it("should format multiple target languages with partial skip", () => {
      const summary = formatSummaryBox(
        {
          videoFile: "presentation.mp4",
          durationMs: 9000,
          detectedLanguage: "ja",
          targetLanguages: ["ja", "en", "zh"],
          skippedLanguages: ["ja"],
          entriesCount: 100,
          outputFiles: [
            "/path/to/presentation.ja.srt",
            "/path/to/presentation.en.srt",
            "/path/to/presentation.zh.srt",
          ],
        },
        "ja",
      );

      expect(summary).toContain("JA");
      expect(summary).toContain("EN");
      expect(summary).toContain("ZH");
      expect(summary).toContain("スキップ");
      expect(summary).toContain("/path/to/presentation.ja.srt");
      expect(summary).toContain("/path/to/presentation.en.srt");
      expect(summary).toContain("/path/to/presentation.zh.srt");
    });

    it("should display cache hits for transcription and specific languages", () => {
      const summary = formatSummaryBox(
        {
          videoFile: "cached-video.mp4",
          durationMs: 1200,
          detectedLanguage: "en",
          targetLanguages: ["ja", "zh"],
          entriesCount: 80,
          outputFiles: ["/path/to/cached-video.ja.srt", "/path/to/cached-video.zh.srt"],
          cacheStatus: {
            transcriptionHit: true,
            cachedLanguages: ["ja"],
          },
        },
        "ja",
      );

      expect(summary).toContain("文字起こし");
      expect(summary).toContain("キャッシュ利用");
      expect(summary).toContain("JA");
      expect(summary).toContain("ZH");
      expect(summary).toContain("キャッシュ");
    });

    it("should display whisperPrompt, prompt, and glossary in summary box when present", () => {
      const summary = formatSummaryBox(
        {
          videoFile: "glossary-video.mp4",
          durationMs: 5000,
          detectedLanguage: "en",
          targetLanguage: "ja",
          entriesCount: 20,
          whisperPrompt: "Antigravity, vsub",
          prompt: "Translate in polite tone",
          glossaryTermsCount: 5,
          outputFiles: ["/path/to/glossary-video.ja.srt"],
        },
        "ja",
      );

      expect(summary).toContain("認識ヒント");
      expect(summary).toContain("Antigravity, vsub");
      expect(summary).toContain("用語集");
      expect(summary).toContain("5 語適用");
      expect(summary).toContain("翻訳指示");
      expect(summary).toContain("Translate in polite tone");
    });

    it("should display backedUpFiles in summary box when present", () => {
      const summary = formatSummaryBox(
        {
          mediaFile: "sample.mp4",
          durationMs: 3000,
          entriesCount: 15,
          backedUpFiles: ["/path/to/sample.ja.srt.bak"],
          outputFiles: ["/path/to/sample.ja.srt"],
        },
        "ja",
      );

      expect(summary).toContain("バックアップ");
      expect(summary).toContain("/path/to/sample.ja.srt.bak");
      expect(summary).toContain("出力ファイル");
      expect(summary).toContain("/path/to/sample.ja.srt");
    });

    it("should display bilingual mode in summary box when present", () => {
      const summaryOriginalFirst = formatSummaryBox(
        {
          mediaFile: "bilingual.mp4",
          durationMs: 3000,
          entriesCount: 15,
          targetLanguage: "ja",
          bilingual: true,
          outputFiles: ["/path/to/bilingual.ja.bilingual.srt"],
        },
        "ja",
      );

      expect(summaryOriginalFirst).toContain("字幕モード");
      expect(summaryOriginalFirst).toContain("バイリンガル併記");
      expect(summaryOriginalFirst).toContain("原語 ➔ 訳語");

      const summaryTargetFirst = formatSummaryBox(
        {
          mediaFile: "bilingual.mp4",
          durationMs: 3000,
          entriesCount: 15,
          targetLanguage: "ja",
          bilingual: { order: "target-first" },
          outputFiles: ["/path/to/bilingual.ja.bilingual.srt"],
        },
        "ja",
      );

      expect(summaryTargetFirst).toContain("字幕モード");
      expect(summaryTargetFirst).toContain("バイリンガル併記");
      expect(summaryTargetFirst).toContain("訳語 ➔ 原語");
    });

    it("should display groq and gemini models in summary box when provided", () => {
      const summary = formatSummaryBox(
        {
          mediaFile: "speech.mp4",
          mediaType: "video",
          durationMs: 5000,
          entriesCount: 25,
          targetLanguage: "ja",
          sttProvider: "groq",
          sttModel: "whisper-large-v3-turbo",
          llmProvider: "gemini",
          llmModel: "gemini-3.8-flash",
          outputFiles: ["/path/to/speech.ja.srt"],
        },
        "ja",
      );

      expect(summary).toContain("文字起こし");
      expect(summary).toContain("Groq");
      expect(summary).toContain("whisper-large-v3-turbo");
      expect(summary).toContain("翻訳モデル");
      expect(summary).toContain("Gemini");
      expect(summary).toContain("gemini-3.8-flash");
    });

    it("should display OpenRouter model when sttProvider is openrouter", () => {
      const summary = formatSummaryBox(
        {
          mediaFile: "speech.mp4",
          mediaType: "video",
          durationMs: 5000,
          entriesCount: 25,
          targetLanguage: "ja",
          sttProvider: "openrouter",
          sttModel: "elevenlabs/scribe-v2",
          outputFiles: ["/path/to/speech.ja.srt"],
        },
        "ja",
      );

      expect(summary).toContain("文字起こし");
      expect(summary).toContain("OpenRouter");
      expect(summary).toContain("elevenlabs/scribe-v2");
    });

    it("should display OpenRouter model when llmProvider is openrouter", () => {
      const summary = formatSummaryBox(
        {
          mediaFile: "speech.mp4",
          mediaType: "video",
          durationMs: 5000,
          entriesCount: 25,
          targetLanguage: "ja",
          sttProvider: "groq",
          sttModel: "whisper-large-v3-turbo",
          llmProvider: "openrouter",
          llmModel: "google/gemini-3.8-flash",
          outputFiles: ["/path/to/speech.ja.srt"],
        },
        "ja",
      );

      expect(summary).toContain("翻訳モデル");
      expect(summary).toContain("OpenRouter");
      expect(summary).toContain("google/gemini-3.8-flash");
      expect(summary).not.toContain("Gemini");
    });

    it("should not display groq model for subtitle input", () => {
      const summary = formatSummaryBox(
        {
          mediaFile: "captions.srt",
          mediaType: "subtitle",
          durationMs: 2000,
          entriesCount: 15,
          targetLanguage: "en",
          sttProvider: "groq",
          sttModel: "whisper-large-v3-turbo",
          llmProvider: "gemini",
          llmModel: "gemini-3.8-flash",
          outputFiles: ["/path/to/captions.en.srt"],
        },
        "ja",
      );

      expect(summary).not.toContain("文字起こし");
      expect(summary).toContain("翻訳モデル");
      expect(summary).toContain("Gemini");
      expect(summary).toContain("gemini-3.8-flash");
    });

    it("should not display gemini model when translation is skipped", () => {
      const summary = formatSummaryBox(
        {
          mediaFile: "speech.mp4",
          mediaType: "video",
          durationMs: 3000,
          entriesCount: 10,
          detectedLanguage: "ja",
          targetLanguage: "ja",
          skippedTranslation: true,
          sttProvider: "groq",
          sttModel: "whisper-large-v3-turbo",
          llmProvider: "gemini",
          llmModel: "gemini-3.8-flash",
          outputFiles: ["/path/to/speech.ja.srt"],
        },
        "ja",
      );

      expect(summary).toContain("Groq");
      expect(summary).toContain("whisper-large-v3-turbo");
      expect(summary).not.toContain("翻訳モデル");
    });

    it("should display cache tag when transcription was hit from cache", () => {
      const summary = formatSummaryBox(
        {
          mediaFile: "cached.mp4",
          mediaType: "video",
          durationMs: 1000,
          entriesCount: 10,
          targetLanguage: "ja",
          sttProvider: "groq",
          sttModel: "whisper-large-v3-turbo",
          llmProvider: "gemini",
          llmModel: "gemini-3.8-flash",
          cacheStatus: { transcriptionHit: true },
          outputFiles: ["/path/to/cached.ja.srt"],
        },
        "ja",
      );

      expect(summary).toContain("Groq");
      expect(summary).toContain("whisper-large-v3-turbo");
      expect(summary).toContain("[キャッシュ利用 ⚡]");
    });
  });

  describe("formatBatchSummaryBox", () => {
    it("should format batch summary box in English by default", () => {
      const summary = formatBatchSummaryBox({
        totalFiles: 3,
        succeededCount: 1,
        failedCount: 1,
        skippedCount: 1,
        totalDurationMs: 12500,
        items: [
          {
            file: "video1.mp4",
            status: "success",
            durationMs: 5000,
            entriesCount: 30,
            outputFiles: ["video1.ja.srt"],
          },
          {
            file: "video2.mp4",
            status: "failed",
            durationMs: 2000,
            error: "FFmpeg codec error",
          },
          {
            file: "video3.mp4",
            status: "skipped",
          },
        ],
      });

      expect(summary).toContain("Batch Processing Summary");
      expect(summary).toContain("3 files");
      expect(summary).toContain("Success: 1");
      expect(summary).toContain("Failed: 1");
      expect(summary).toContain("Skipped: 1");
      expect(summary).toContain("12.5s");
      expect(summary).toContain("video1.mp4");
      expect(summary).toContain("30 lines");
      expect(summary).toContain("video2.mp4");
      expect(summary).toContain("Error:");
      expect(summary).toContain("FFmpeg codec error");
    });

    it("should format batch summary box with success, fail, and skipped items in Japanese", () => {
      const summary = formatBatchSummaryBox(
        {
          totalFiles: 3,
          succeededCount: 1,
          failedCount: 1,
          skippedCount: 1,
          totalDurationMs: 12500,
          items: [
            {
              file: "video1.mp4",
              status: "success",
              durationMs: 5000,
              entriesCount: 30,
              outputFiles: ["video1.ja.srt", "video1.ja.vtt"],
            },
            {
              file: "video2.mp4",
              status: "failed",
              durationMs: 2000,
              error: "FFmpeg codec error",
            },
            {
              file: "video3.mp4",
              status: "skipped",
            },
          ],
        },
        "ja",
      );

      expect(summary).toContain("バッチ処理総合サマリー");
      expect(summary).toContain("3 ファイル");
      expect(summary).toContain("成功: 1");
      expect(summary).toContain("失敗: 1");
      expect(summary).toContain("スキップ: 1");
      expect(summary).toContain("12.5s");
      expect(summary).toContain("video1.mp4");
      expect(summary).toContain("30行");
      expect(summary).toContain("video1.ja.srt");
      expect(summary).toContain("video2.mp4");
      expect(summary).toContain("FFmpeg codec error");
      expect(summary).toContain("video3.mp4");
      expect(summary).toContain("スキップ");
    });
  });

  describe("showSpinnerNotice", () => {
    it.each(["info", "warn", "fail", "succeed"] as const)(
      "routes %s notices according to verbosity",
      (kind) => {
        const spinner = createSpinner("", { isSilent: true });
        const info = vi.spyOn(spinner, "info");
        const warn = vi.spyOn(spinner, "warn");
        const fail = vi.spyOn(spinner, "fail");
        const succeed = vi.spyOn(spinner, "succeed");
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
          showSpinnerNotice(spinner, true, kind, "Test notice");
          expect(error.mock.calls.map(([text]) => stripVTControlCharacters(String(text)))).toEqual([
            kind === "fail"
              ? "✖ Test notice"
              : kind === "succeed"
                ? "✔ Test notice"
                : "Test notice",
          ]);
          expect(info).not.toHaveBeenCalled();
          expect(warn).not.toHaveBeenCalled();
          expect(fail).not.toHaveBeenCalled();
          expect(succeed).not.toHaveBeenCalled();
          error.mockClear();
          showSpinnerNotice(spinner, false, kind, "Test notice");
          expect(spinner[kind]).toHaveBeenCalledExactlyOnceWith("Test notice");
          expect(error).not.toHaveBeenCalled();
        } finally {
          vi.restoreAllMocks();
        }
      },
    );
  });

  describe("createSpinner", () => {
    it("should create silent spinner without errors", () => {
      const spinner = createSpinner("Testing...", { isSilent: true });
      expect(() => {
        spinner.start("Starting...");
        spinner.updateText("Updating...");
        spinner.warn("Warning...");
        spinner.info("Info...");
        spinner.succeed("Done");
        spinner.fail("Failed");
        spinner.stop();
      }).not.toThrow();
    });
  });
});
