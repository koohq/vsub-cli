import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runBatchPipeline } from "./batch.js";
import {
  computeEntriesHash,
  createCachedTranslation,
  getCacheStats,
  loadMediaCache,
  saveRefinementCache,
  saveTranslationCache,
} from "./cache.js";
import { createProgram } from "./cli.js";
import { DEFAULT_GEMINI_MODEL, ensureApiKeys, getConfig, saveGlobalConfig } from "./config.js";
import {
  burnSubtitlesToVideo,
  checkFfmpeg,
  embedSubtitlesToVideo,
  probeVideoChapters,
} from "./ffmpeg.js";
import { getI18n } from "./i18n/index.js";
import { runInitWizard } from "./init.js";
import {
  processChaptersPipeline,
  processMediaPipeline,
  processSummaryPipeline,
} from "./pipeline.js";
import * as safetyModule from "./safety.js";
import { parseSrt, reflowSrtEntries, stringifySrt } from "./srt.js";
import { isolateConfigAndEnv } from "./test-support/isolate-config-env.js";
import * as selectModule from "./text/select.js";
import {
  DEFAULT_CONTEXT_WINDOW_SIZE,
  generateSceneNotes,
  refineSrtEntries,
  SCENE_NOTES_CANDIDATES,
  translateSrtEntries,
} from "./text/tasks.js";
import { getTranslationResumeHint, TranslationStoppedError } from "./translation.js";
import * as ui from "./ui.js";
import { notifyUpdateIfAvailable } from "./updater.js";
import { getCurrentVersion } from "./version.js";

const { mockConfig } = vi.hoisted(() => ({
  mockConfig: {
    groqApiKey: "test-groq-key",
    geminiApiKey: "test-gemini-key",
    openrouterApiKey: "test-openrouter-key",
    ffmpegPath: "ffmpeg",
    lang: "en" as const,
    disableUpdateCheck: false,
    concurrency: undefined as number | undefined,
  },
}));

vi.mock("./config.js", async (importOriginal) => {
  return {
    ...(await importOriginal<typeof import("./config.js")>()),
    DEFAULT_GEMINI_MODEL: "gemini-3.8-flash",
    DEFAULT_GROQ_MODEL: "whisper-large-v3-turbo",
    getConfig: vi.fn().mockReturnValue(mockConfig),
    ensureApiKeys: vi.fn().mockImplementation(async (cfg?: object) => ({
      ...mockConfig,
      ...cfg,
    })),
    getGlobalConfigDir: vi.fn().mockReturnValue("/mock/config/dir"),
    getGlobalConfigPath: vi.fn().mockReturnValue("/mock/config/dir/config.json"),
    loadGlobalConfig: vi.fn().mockReturnValue({}),
    saveGlobalConfig: vi.fn(),
    validateApiKeys: vi.fn().mockReturnValue({ valid: true, missing: [] }),
  };
});

vi.mock("./text/tasks.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./text/tasks.js")>();
  return {
    ...actual,
    translateSrtEntries: vi.fn().mockImplementation(async (entries: unknown[]) => entries),
    generateSceneNotes: vi.fn().mockResolvedValue({ notes: "Scene notes", politeness: [] }),
    refineSrtEntries: vi
      .fn()
      .mockImplementation(async (entries) => ({ entries, fallbackChunks: 0, totalChunks: 1 })),
  };
});

vi.mock("./cache.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./cache.js")>();
  return {
    ...actual,
    loadMediaCache: vi.fn().mockReturnValue(null),
    saveTranslationCache: vi.fn(),
    saveRefinementCache: vi.fn(),
    saveSceneNotesCache: vi.fn(),
    getCacheStats: vi.fn().mockImplementation((cacheDir?: string) => ({
      cacheDir,
      count: 0,
      totalBytes: 0,
    })),
  };
});

vi.mock("./srt.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./srt.js")>();
  return {
    ...actual,
    reflowSrtEntries: vi.fn(actual.reflowSrtEntries),
  };
});

vi.mock("./ffmpeg.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ffmpeg.js")>();
  return {
    ...actual,
    checkFfmpeg: vi.fn().mockResolvedValue(undefined),
    burnSubtitlesToVideo: vi.fn().mockResolvedValue("output.mp4"),
    embedSubtitlesToVideo: vi.fn().mockResolvedValue("output.mp4"),
    probeVideoChapters: vi.fn(),
  };
});

vi.mock("./updater.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./updater.js")>();
  return {
    ...actual,
    notifyUpdateIfAvailable: vi.fn().mockResolvedValue(undefined),
    checkUpdate: vi.fn(),
    isStandaloneBinary: vi.fn().mockReturnValue(false),
    performSelfUpdate: vi.fn(),
  };
});

vi.mock("./pipeline.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./pipeline.js")>();
  return {
    ...actual,
    processMediaPipeline: vi.fn().mockResolvedValue({ stdoutContent: undefined }),
    processChaptersPipeline: vi.fn().mockResolvedValue(undefined),
    processSummaryPipeline: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("./batch.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./batch.js")>();
  return {
    ...actual,
    runBatchPipeline: vi.fn().mockResolvedValue({ failedCount: 0 }),
  };
});

vi.mock("./init.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./init.js")>();
  return {
    ...actual,
    runInitWizard: vi.fn().mockResolvedValue(undefined),
  };
});

describe("CLI integration harness", () => {
  let exitSpy: ReturnType<typeof vi.spyOn>;
  let logSpy: ReturnType<typeof vi.spyOn>;
  let tmpDir: string;
  let dummySrtPath: string;
  let dummyVideoPath: string;

  beforeEach(() => {
    vi.clearAllMocks();
    exitSpy = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vsub-cli-test-"));
    dummySrtPath = path.join(tmpDir, "sample.srt");
    dummyVideoPath = path.join(tmpDir, "video.mp4");
    fs.writeFileSync(
      dummySrtPath,
      "1\n00:00:01,000 --> 00:00:03,000\nFirst subtitle\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond subtitle\n",
      "utf-8",
    );
    fs.writeFileSync(dummyVideoPath, "");
  });

  afterEach(() => {
    mockConfig.concurrency = undefined;
    exitSpy.mockRestore();
    logSpy.mockRestore();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  async function runCli(...args: string[]): Promise<void> {
    const program = createProgram();
    await program.parseAsync(["node", "vsub", ...args]);
  }

  it.each(["main", "batch", "translate"])("forwards scene flags for %s", async (name) => {
    const cmd =
      name === "main" ? createProgram() : createProgram().commands.find((c) => c.name() === name);
    expect(cmd?.options.some((o) => o.long === "--auto-context")).toBe(true);
    expect(cmd?.options.some((o) => o.long === "--no-auto-context")).toBe(true);
    for (const enabled of [true, false]) {
      vi.clearAllMocks();
      const args =
        name === "main"
          ? [dummyVideoPath]
          : name === "batch"
            ? ["batch", "videos"]
            : ["translate", dummySrtPath, "--stdout"];
      await runCli(...args, enabled ? "--auto-context" : "--no-auto-context");
      if (name === "translate")
        expect(generateSceneNotes).toHaveBeenCalledTimes(enabled ? SCENE_NOTES_CANDIDATES : 0);
      else
        expect(
          vi.mocked(name === "main" ? processMediaPipeline : runBatchPipeline).mock.calls[0]?.[0],
        ).toMatchObject({ autoContext: enabled });
      expect(exitSpy).not.toHaveBeenCalled();
    }
  });
  it.each(["chapters", "summarize"])("omits scene flags for %s", (name) => {
    expect(
      createProgram()
        .commands.find((c) => c.name() === name)
        ?.options.some((o) => o.long?.includes("auto-context")),
    ).toBe(false);
  });

  describe.each([
    { command: "main", args: ["video.mp4"], run: () => processMediaPipeline },
    { command: "batch", args: ["batch", "videos"], run: () => runBatchPipeline },
    { command: "chapters", args: ["chapters", "video.mp4"], run: () => processChaptersPipeline },
    { command: "summarize", args: ["summarize", "video.mp4"], run: () => processSummaryPipeline },
  ])("$command keyterms flags", ({ command, args, run }) => {
    it("documents keyterms in help in the expected position", () => {
      const program = createProgram();
      const cmd =
        command === "main" ? program : program.commands.find((item) => item.name() === command);
      const help = stripVTControlCharacters(cmd?.helpInformation() ?? "").replace(/\s+/g, " ");
      expect(help).toContain(
        "--keyterms Also send glossary source terms as keyterms to OpenRouter's elevenlabs/scribe models (costs about 25% more); by default only microsoft/mai-transcribe-2.5 receives them, at no extra cost (default: VSUB_KEYTERMS, config, or mai-transcribe-2.5 only; up to 100 terms)",
      );
      expect(help).toContain(
        "--no-keyterms Do not send glossary keyterms to any model, including microsoft/mai-transcribe-2.5, even if VSUB_KEYTERMS or the config turns them on",
      );
      const optionNames = cmd?.options.map((opt) => opt.long) ?? [];
      const anchor = command === "main" || command === "batch" ? "--no-refine" : "--no-diarize";
      expect(optionNames[optionNames.indexOf(anchor) + 1]).toBe("--keyterms");
      expect(optionNames[optionNames.indexOf("--keyterms") + 1]).toBe("--no-keyterms");
    });

    it.each([
      { flags: [], expected: undefined },
      { flags: ["--keyterms"], expected: true },
      { flags: ["--no-keyterms"], expected: false },
      { flags: ["--keyterms", "--no-keyterms"], expected: false },
      { flags: ["--no-keyterms", "--keyterms"], expected: true },
    ])("forwards $flags as $expected", async ({ flags, expected }) => {
      await runCli(...args, ...flags);
      expect(vi.mocked(run()).mock.calls[0]?.[0].keyterms).toBe(expected);
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  it.each(["translate", "burn", "embed"])("does not add keyterms flags to %s", (name) => {
    const command = createProgram().commands.find((cmd) => cmd.name() === name);
    expect(command?.options.some((option) => option.long?.includes("keyterms"))).toBe(false);
  });

  describe.each([
    { command: "main", args: ["video.mp4"], run: () => processMediaPipeline },
    { command: "batch", args: ["batch", "videos"], run: () => runBatchPipeline },
    { command: "chapters", args: ["chapters", "video.mp4"], run: () => processChaptersPipeline },
    { command: "summarize", args: ["summarize", "video.mp4"], run: () => processSummaryPipeline },
  ])("$command speaker flags", ({ command, args, run }) => {
    it.each([
      { flags: [], expected: undefined },
      { flags: ["--diarize"], expected: true },
      { flags: ["--no-diarize"], expected: false },
      { flags: ["--diarize", "--no-diarize"], expected: false },
      { flags: ["--no-diarize", "--diarize"], expected: true },
    ])("forwards $flags as $expected", async ({ flags, expected }) => {
      const program = createProgram();
      const cmd =
        command === "main" ? program : program.commands.find((cmd) => cmd.name() === command);
      expect(cmd?.options.some((option) => option.long === "--diarize")).toBe(true);
      expect(cmd?.options.some((option) => option.long === "--no-diarize")).toBe(true);
      await runCli(...args, ...flags);
      expect(vi.mocked(run()).mock.calls[0]?.[0].diarize).toBe(expected);
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  it.each(["translate", "burn", "embed"])("does not add speaker flags to %s", (name) => {
    const command = createProgram().commands.find((cmd) => cmd.name() === name);
    expect(command?.options.some((option) => option.long?.includes("diarize"))).toBe(false);
  });

  it.each(["en", "ja"])(
    "stops translate before safety and keys on unreadable context (%s)",
    async (lang) => {
      const notes = path.join(tmpDir, "cast.txt");
      fs.writeFileSync(notes, "notes");
      const read = fs.readFileSync;
      const readSpy = vi.spyOn(fs, "readFileSync").mockImplementation((...args) => {
        if (args[0] === notes) throw new Error("denied");
        return read(...args);
      });
      const safety = vi.spyOn(safetyModule, "ensureWritableTargets");
      const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await runCli("translate", dummySrtPath, "--context", notes, "--lang", lang, "--verbose");
        expect(
          stderr.mock.calls.map(([line]) => stripVTControlCharacters(String(line))).join("\n"),
        ).toContain(getI18n(lang).common.contextReadFailed("cast.txt", "denied"));
        expect(safety).not.toHaveBeenCalled();
        expect(ensureApiKeys).not.toHaveBeenCalled();
        expect(translateSrtEntries).not.toHaveBeenCalled();
      } finally {
        readSpy.mockRestore();
        safety.mockRestore();
        stderr.mockRestore();
      }
    },
  );

  it.each(["main", "batch", "translate"])(
    "accepts and forwards --context for %s",
    async (command) => {
      const notes = "Alex manages the shop.";
      const program = createProgram();
      const cmd =
        command === "main" ? program : program.commands.find((item) => item.name() === command);
      expect(cmd?.options.find((option) => option.long === "--context")?.flags).toBe(
        "--context <text-or-path>",
      );
      await runCli(
        ...(command === "main"
          ? [dummyVideoPath]
          : command === "batch"
            ? ["batch", "videos"]
            : ["translate", dummySrtPath, "--overwrite"]),
        "--context",
        notes,
      );
      if (command === "translate") {
        expect(vi.mocked(translateSrtEntries).mock.calls[0]?.[5]).toEqual(
          expect.objectContaining({ contextNotes: notes }),
        );
        expect(vi.mocked(saveTranslationCache).mock.calls[0]?.[2]).toEqual(
          expect.objectContaining({ contextHash: expect.stringMatching(/^[a-f0-9]{64}$/) }),
        );
      } else {
        expect(command === "main" ? processMediaPipeline : runBatchPipeline).toHaveBeenCalledWith(
          expect.objectContaining({ context: notes }),
        );
      }
    },
  );

  it.each([false, true])(
    "logs resolved translate context only in verbose mode (file: %s)",
    async (fromFile) => {
      const text = "Alex manages the shop.";
      const file = path.join(tmpDir, "cast.txt");
      fs.writeFileSync(file, `\uFEFF ${text}\n`);
      const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        for (const verbose of [false, true]) {
          stderr.mockClear();
          await runCli(
            "translate",
            dummySrtPath,
            "--context",
            fromFile ? file : text,
            "--overwrite",
            ...(verbose ? ["--verbose"] : []),
          );
          const contextLines = stderr.mock.calls
            .map(([line]) => stripVTControlCharacters(String(line)))
            .filter((line) => line.startsWith("[Context]"));
          expect(contextLines).toEqual(
            verbose
              ? [
                  `[Context] Background notes from ${fromFile ? "cast.txt" : "--context"} (${text.length} chars)`,
                ]
              : [],
          );
        }
      } finally {
        stderr.mockRestore();
      }
    },
  );

  it.each(["burn", "embed"])("passes explicit Japanese to %s FFmpeg calls", async (command) => {
    await runCli("-l", "ja", command, dummyVideoPath, dummySrtPath);
    expect(checkFfmpeg).toHaveBeenCalledWith("ffmpeg", "ja");
    if (command === "embed") {
      expect(embedSubtitlesToVideo).toHaveBeenCalledWith(
        dummyVideoPath,
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ lang: "ja" }),
      );
    }
  });

  describe.each([
    {
      command: "embed",
      operation: embedSubtitlesToVideo,
      message: "Only the new subtitle tracks were embedded.",
    },
    {
      command: "burn",
      operation: burnSubtitlesToVideo,
      message: "Burned using FFmpeg's default stream selection.",
    },
  ])("$command fallback", ({ command, operation, message }) => {
    it.each([false, true])("reports the warning (verbose: %s)", async (verbose) => {
      const spinner = ui.createSpinner("", { isSilent: true });
      const warn = vi.spyOn(spinner, "warn");
      const create = vi.spyOn(ui, "createSpinner").mockReturnValue(spinner);
      const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(operation).mockImplementationOnce(async (_video, _subtitles, output, options) => {
        options?.warn?.(message);
        return output;
      });
      try {
        await runCli(command, dummyVideoPath, dummySrtPath, ...(verbose ? ["--verbose"] : []));
        const lines = stderr.mock.calls.map(([line]) => stripVTControlCharacters(String(line)));
        expect(lines.filter((line) => line.includes(message))).toEqual(verbose ? [message] : []);
        expect(warn.mock.calls).toEqual(verbose ? [] : [[message]]);
      } finally {
        stderr.mockRestore();
        create.mockRestore();
      }
    });
  });

  it("passes the configured display language to FFmpeg", async () => {
    vi.mocked(getConfig).mockReturnValueOnce({ ...mockConfig, lang: "ja" });
    await runCli("embed", dummyVideoPath, dummySrtPath);
    expect(checkFfmpeg).toHaveBeenCalledWith("ffmpeg", "ja");
    expect(embedSubtitlesToVideo).toHaveBeenCalledWith(
      dummyVideoPath,
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ lang: "ja" }),
    );
  });

  describe("OpenAI-compatible config", () => {
    afterEach(() => {
      vi.mocked(getConfig).mockReturnValue(mockConfig);
    });

    it("saves normalized common reasoning effort", async () => {
      await runCli("config", "set", "--llm-reasoning-effort", " Medium ");
      expect(saveGlobalConfig).toHaveBeenCalledWith(
        expect.objectContaining({ llmReasoningEffort: "medium" }),
        expect.anything(),
      );
    });
    it("does not save invalid common effort", async () => {
      await runCli("config", "set", "--llm-reasoning-effort", "Bogus");
      expect(saveGlobalConfig).not.toHaveBeenCalled();
      expect(exitSpy).toHaveBeenCalledWith(1);
    });
    it.each(["en", "ja"] as const)(
      "shows common effort without rejecting invalid settings (%s)",
      async (lang) => {
        const label = lang === "en" ? "LLM Reasoning Effort" : "テキスト生成の推論レベル";
        for (const value of [" Medium ", " Bogus ", " "]) {
          logSpy.mockClear();
          vi.mocked(getConfig).mockReturnValue({
            ...mockConfig,
            openrouterLlmModel: "test-model",
            llmReasoningEffort: value,
          });
          await runCli("config", "show", "--lang", lang);
          const lines = stripVTControlCharacters(
            logSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n"),
          ).split("\n");
          if (value.trim()) {
            const modelRow = lines.findIndex((line) =>
              line.includes(getI18n(lang).config.showLabels.openrouterLlmModel),
            );
            expect(lines[modelRow + 1]).toMatch(
              new RegExp(`${label}\\s+: ${value.includes("Medium") ? "medium" : "Bogus"}`),
            );
            expect(lines.join("\n")).not.toContain("invalid provider");
          } else expect(lines.join("\n")).not.toContain(label);
        }
        expect(exitSpy).not.toHaveBeenCalled();
      },
    );
    it.each(["main", "batch", "translate", "chapters", "summarize"])(
      "offers the common effort flag on %s",
      (name) => {
        const program = createProgram();
        const command =
          name === "main" ? program : program.commands.find((entry) => entry.name() === name);
        expect(command?.helpInformation()).toContain("--llm-reasoning-effort <level>");
      },
    );

    it.each([" low ", " High ", " "])("saves only nonblank reasoning effort %j", async (value) => {
      await runCli("config", "set", "--openai-compatible-llm-reasoning-effort", value);
      if (value.trim())
        expect(saveGlobalConfig).toHaveBeenCalledWith(
          expect.objectContaining({ openaiCompatibleLlmReasoningEffort: value.trim() }),
          expect.anything(),
        );
      else expect(saveGlobalConfig).not.toHaveBeenCalled();
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it.each(["en", "ja"] as const)("shows reasoning effort only when set (%s)", async (lang) => {
      const label =
        lang === "en"
          ? "OpenAI-compatible LLM Reasoning Effort"
          : "OpenAI 互換のテキスト生成の推論レベル";
      vi.mocked(getConfig).mockReturnValue({
        ...mockConfig,
        openaiCompatibleLlmModel: "test-llm",
        openaiCompatibleLlmReasoningEffort: "High",
      });
      await runCli("config", "show", "--lang", lang);
      const output = stripVTControlCharacters(
        logSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n"),
      );
      const lines = output.split("\n");
      const modelRow = lines.findIndex((line) =>
        line.includes(getI18n(lang).config.showLabels.openaiCompatibleLlmModel),
      );
      expect(lines[modelRow + 1]).toMatch(new RegExp(`${label}\\s+: High`));
      logSpy.mockClear();
      vi.mocked(getConfig).mockReturnValue(mockConfig);
      await runCli("config", "show", "--lang", lang);
      expect(
        stripVTControlCharacters(
          logSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n"),
        ),
      ).not.toContain(label);
    });

    it.each(["stt", "llm"] as const)(
      "ignores blank optional %s values without clearing saved settings",
      async (side) => {
        await runCli(
          "config",
          "set",
          `--openai-compatible-${side}-key`,
          " ",
          `--openai-compatible-${side}-model`,
          " ",
        );
        expect(saveGlobalConfig).not.toHaveBeenCalled();
        expect(exitSpy).not.toHaveBeenCalled();
      },
    );
    it.each(["en", "ja"] as const)(
      "validates the LLM URL before any settings are saved (%s)",
      async (lang) => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
          await runCli(
            "config",
            "set",
            "--lang",
            lang,
            "--openai-compatible-stt-base-url",
            "http://localhost:8000/v1/",
            "--openai-compatible-llm-base-url",
            " not a url ",
          );
          expect(exitSpy).toHaveBeenCalledWith(1);
          expect(saveGlobalConfig).not.toHaveBeenCalled();
          const text = stripVTControlCharacters(String(error.mock.calls[0]?.[0]));
          expect(text).toBe(
            lang === "en"
              ? '\n✖ Invalid URL for --openai-compatible-llm-base-url: "not a url". Use an http:// or https:// URL such as http://localhost:11434/v1.\n'
              : '\n✖ --openai-compatible-llm-base-url の URL が正しくありません: "not a url"。http://localhost:11434/v1 のような http:// か https:// の URL を指定してください。\n',
          );
        } finally {
          error.mockRestore();
        }
      },
    );
    it.each(["en", "ja"] as const)("shows all six configured rows in order (%s)", async (lang) => {
      vi.mocked(getConfig).mockReturnValue({
        ...mockConfig,
        openaiCompatibleSttBaseUrl: "http://localhost:8000/v1",
        openaiCompatibleSttApiKey: "test-key-1234",
        openaiCompatibleSttModel: "test-stt",
        openaiCompatibleLlmBaseUrl: "http://localhost:11434/v1",
        openaiCompatibleLlmApiKey: "test-key-5678",
        openaiCompatibleLlmModel: "test-llm",
      });
      await runCli("config", "show", "--lang", lang);
      const output = stripVTControlCharacters(
        logSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n"),
      );
      const labels = getI18n(lang).config.showLabels;
      const rows = [
        labels.openaiCompatibleSttBaseUrl,
        labels.openaiCompatibleSttApiKey,
        labels.openaiCompatibleSttModel,
        labels.openaiCompatibleLlmBaseUrl,
        labels.openaiCompatibleLlmApiKey,
        labels.openaiCompatibleLlmModel,
      ];
      let previous = -1;
      for (const label of rows) {
        const current = output.indexOf(label);
        expect(current).toBeGreaterThan(previous);
        previous = current;
      }
      expect(output).toContain("test...1234");
      expect(output).toContain("test...5678");
      logSpy.mockClear();
      vi.mocked(getConfig).mockReturnValue(mockConfig);
      await runCli("config", "show", "--lang", lang);
      const empty = stripVTControlCharacters(
        logSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n"),
      );
      for (const label of rows) expect(empty).not.toContain(label);
    });
    it.each(["main", "batch", "chapters", "summarize", "translate"])(
      "documents compatible providers and models in %s help",
      (name) => {
        const program = createProgram();
        const command =
          name === "main" ? program : program.commands.find((cmd) => cmd.name() === name);
        const help = stripVTControlCharacters(command?.helpInformation() ?? "").replace(
          /\s+/g,
          " ",
        );
        const sides = name === "translate" ? ["llm"] : ["stt", "llm"];
        for (const side of sides) {
          expect(help).toContain(
            side === "stt"
              ? "Transcription provider: openrouter, groq, or openai-compatible (default: VSUB_STT_PROVIDER, config, or chosen from your API keys)"
              : "Text generation provider for translation, chapters and summaries: gemini, openrouter, or openai-compatible (default: VSUB_LLM_PROVIDER, config, or chosen from your API keys)",
          );
          expect(help).toContain(
            side === "stt"
              ? "Transcription model for the chosen provider (default: microsoft/mai-transcribe-2.5 on OpenRouter (elevenlabs/scribe-v3 with --diarize), whisper-large-v3-turbo on Groq, the configured model on openai-compatible)"
              : "Model for the chosen text generation provider (default: gemini-3.8-flash on Gemini, google/gemini-3.8-flash on OpenRouter, the configured model on openai-compatible)",
          );
        }
        expect(help).not.toContain("--openai-compatible-stt-base-url");
        expect(help).not.toContain("--openai-compatible-llm-key");
        expect(help).not.toContain("--openai-compatible-llm-reasoning-effort");
      },
    );
    it.each([
      [
        "main",
        " and pass them to translation; subtitles are also cut where the speaker changes (default: VSUB_DIARIZE, config, or off)",
      ],
      [
        "batch",
        " and pass them to translation; subtitles are also cut where the speaker changes (default: VSUB_DIARIZE, config, or off)",
      ],
      [
        "chapters",
        ", so the transcript cache matches the main command (labels are not used for chapters or summaries)",
      ],
      [
        "summarize",
        ", so the transcript cache matches the main command (labels are not used for chapters or summaries)",
      ],
      [
        "config set",
        " by default in the main command, batch, chapters, and summarize (true/false)",
      ],
    ])("documents speaker labels in %s help", (name, suffix) => {
      const program = createProgram();
      const command =
        name === "main"
          ? program
          : name === "config set"
            ? program.commands
                .find((cmd) => cmd.name() === "config")
                ?.commands.find((cmd) => cmd.name() === "set")
            : program.commands.find((cmd) => cmd.name() === name);
      const help = stripVTControlCharacters(command?.helpInformation() ?? "").replace(/\s+/g, " ");
      expect(help).toContain(
        `Ask OpenRouter's elevenlabs/scribe models and microsoft/mai-transcribe-2.5 for speaker labels (elevenlabs/scribe-v3 unless a model is set)${suffix}`,
      );
    });
    it("places all compatible config flags after the OpenRouter model", () => {
      const command = createProgram()
        .commands.find((cmd) => cmd.name() === "config")
        ?.commands.find((cmd) => cmd.name() === "set");
      const names = command?.options.map((option) => option.long) ?? [];
      expect(
        names.slice(names.indexOf("--openrouter-llm-model") + 1, names.indexOf("--ffmpeg-path")),
      ).toEqual([
        "--llm-reasoning-effort",
        "--openai-compatible-stt-base-url",
        "--openai-compatible-stt-key",
        "--openai-compatible-stt-model",
        "--openai-compatible-llm-base-url",
        "--openai-compatible-llm-key",
        "--openai-compatible-llm-model",
        "--openai-compatible-llm-reasoning-effort",
      ]);
      const help = stripVTControlCharacters(command?.helpInformation() ?? "").replace(/\s+/g, " ");
      expect(help).toContain(
        "Default OpenRouter transcription model (when unset: microsoft/mai-transcribe-2.5, or elevenlabs/scribe-v3 with --diarize)",
      );
      expect(help).toContain("OpenAI-compatible endpoints");
      expect(help).toContain(
        "Base URL of an OpenAI-compatible transcription API (e.g. http://localhost:8000/v1; untested)",
      );
      expect(help).toContain("API key for the OpenAI-compatible transcription API (optional)");
      expect(help).toContain("Model for the OpenAI-compatible transcription API (e.g. whisper-1)");
      expect(help).toContain(
        "Base URL of an OpenAI-compatible text generation API (e.g. http://localhost:11434/v1; untested)",
      );
      expect(help).toContain("API key for the OpenAI-compatible text generation API (optional)");
      expect(help).toContain(
        "Model for the OpenAI-compatible text generation API (must support JSON schema output)",
      );
    });

    it("saves six trimmed values and explicit providers", async () => {
      await runCli(
        "config",
        "set",
        "--stt-provider",
        "OpenAI-Compatible",
        "--llm-provider",
        "openai-compatible",
        "--openai-compatible-stt-base-url",
        " http://localhost:8000/v1/// ",
        "--openai-compatible-stt-key",
        " test-key-1234 ",
        "--openai-compatible-stt-model",
        " test-stt ",
        "--openai-compatible-llm-base-url",
        " http://localhost:11434/v1/ ",
        "--openai-compatible-llm-key",
        " test-key-5678 ",
        "--openai-compatible-llm-model",
        " test-llm ",
      );
      expect(saveGlobalConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          sttProvider: "openai-compatible",
          llmProvider: "openai-compatible",
          openaiCompatibleSttBaseUrl: "http://localhost:8000/v1",
          openaiCompatibleSttApiKey: "test-key-1234",
          openaiCompatibleSttModel: "test-stt",
          openaiCompatibleLlmBaseUrl: "http://localhost:11434/v1",
          openaiCompatibleLlmApiKey: "test-key-5678",
          openaiCompatibleLlmModel: "test-llm",
        }),
        expect.anything(),
      );
    });
    it.each(["en", "ja"] as const)("rejects invalid URLs atomically (%s)", async (lang) => {
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await runCli(
          "config",
          "set",
          "--lang",
          lang,
          "--groq-key",
          "test-key-1234",
          "--openai-compatible-stt-base-url",
          "ftp://example.invalid",
        );
        expect(exitSpy).toHaveBeenCalledWith(1);
        expect(saveGlobalConfig).not.toHaveBeenCalled();
        const output = stripVTControlCharacters(String(err.mock.calls[0]?.[0]));
        expect(output).toContain(
          lang === "en"
            ? "Invalid URL for --openai-compatible-stt-base-url"
            : "--openai-compatible-stt-base-url の URL が正しくありません",
        );
      } finally {
        err.mockRestore();
      }
    });
    it.each(["en", "ja"] as const)(
      "shows only configured rows, masks keys and tolerates missing models (%s)",
      async (lang) => {
        vi.mocked(getConfig).mockReturnValue({
          ...mockConfig,
          sttProvider: "openai-compatible",
          llmProvider: "openai-compatible",
          openaiCompatibleSttBaseUrl: "http://localhost:8000/v1",
          openaiCompatibleSttApiKey: "test-key-1234",
          openaiCompatibleLlmBaseUrl: "http://localhost:11434/v1",
          openaiCompatibleLlmApiKey: "test-key-5678",
          openaiCompatibleLlmModel: "test-llm",
        });
        await runCli("config", "show", "--lang", lang);
        const output = stripVTControlCharacters(
          logSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n"),
        );
        expect(output).toContain(
          `OpenAI-compatible ${getI18n(lang).config.notConfigured} [setting]`,
        );
        expect(output).toContain("http://localhost:8000/v1");
        expect(output).toContain("test...1234");
        expect(output).toContain("test...5678");
        expect(output).not.toContain("test-key-");
        expect(output).not.toContain(
          lang === "en" ? "OpenAI-compatible STT Model" : "OpenAI 互換の文字起こしモデル",
        );
      },
    );
  });

  describe("chapters, summarize and reflow limit options", () => {
    afterEach(() => {
      vi.mocked(getConfig).mockReturnValue(mockConfig);
    });

    describe.each([
      { command: "chapters", format: "txt", getMock: () => processChaptersPipeline },
      { command: "summarize", format: "md", getMock: () => processSummaryPipeline },
    ])("$command arguments", ({ command, format, getMock }) => {
      it.each([undefined, "Term A=用語A"])("forwards glossary %s", async (glossary) => {
        await runCli(command, "sample.srt", ...(glossary ? ["--glossary", glossary] : []));
        expect(getMock()).toHaveBeenCalledWith(expect.objectContaining({ glossary }));
      });

      it("documents glossary immediately after prompt", () => {
        const subcommand = createProgram().commands.find((item) => item.name() === command);
        const help = stripVTControlCharacters(subcommand?.helpInformation() ?? "");
        const destination = command === "chapters" ? "chapter titles" : "the summary";
        expect(help).toContain("--glossary <path-or-terms>");
        expect(help.replace(/\s+/g, " ")).toContain(
          `Glossary file path (JSON) or inline terms (key=val,key=val) for names and terms in ${destination} and Groq recognition hints (default: VSUB_GLOSSARY or config)`,
        );
        const optionNames = subcommand?.options.map((option) => option.long) ?? [];
        expect(optionNames[optionNames.indexOf("--prompt") + 1]).toBe("--glossary");
      });
      it.each([false, true])("pins all pipeline fields (explicit: %s)", async (explicit) => {
        await runCli(
          command,
          "sample.srt",
          ...(explicit
            ? [
                "-t",
                "en",
                "-f",
                "json",
                "-o",
                "result.json",
                "--stdout",
                "--prompt",
                "test prompt",
                "--gemini-model",
                "test-gemini",
                "--llm-provider",
                "openrouter",
                "--llm-model",
                "test-llm",
                "--stt-provider",
                "groq",
                "--stt-model",
                "test-stt",
                "--groq-model",
                "test-groq",
                "--whisper-prompt",
                "test hint",
                "-w",
                "--backup",
                "--no-cache",
                "--fresh",
                "--cache-dir",
                "test-cache",
                "--verbose",
                "--lang",
                "ja",
                "--no-update-check",
              ]
            : []),
        );
        expect(getMock()).toHaveBeenCalledExactlyOnceWith({
          inputFile: "sample.srt",
          targetLang: explicit ? "en" : undefined,
          format: explicit ? "json" : format,
          output: explicit ? "result.json" : undefined,
          stdout: explicit,
          prompt: explicit ? "test prompt" : undefined,
          glossary: undefined,
          geminiModel: explicit ? "test-gemini" : undefined,
          llmProvider: explicit ? "openrouter" : undefined,
          llmModel: explicit ? "test-llm" : undefined,
          sttProvider: explicit ? "groq" : undefined,
          sttModel: explicit ? "test-stt" : undefined,
          groqModel: explicit ? "test-groq" : undefined,
          whisperPrompt: explicit ? "test hint" : undefined,
          overwrite: explicit,
          backup: explicit,
          noCache: explicit,
          fresh: explicit,
          cacheDir: explicit ? "test-cache" : undefined,
          verbose: explicit,
          lang: explicit ? "ja" : "en",
        });
        expect(exitSpy).not.toHaveBeenCalled();
      });
    });

    it.each(["12.7", "0", "abc"])("pins config set --max-length %s", async (value) => {
      await runCli("config", "set", "--max-length", value);
      if (value === "12.7") {
        expect(saveGlobalConfig).toHaveBeenCalledExactlyOnceWith(
          { maxLength: 12 },
          expect.anything(),
        );
      } else {
        expect(saveGlobalConfig).not.toHaveBeenCalled();
      }
    });

    it.each(["12.7", "0", "abc", "-1"])("pins translate reflow limits %s", async (value) => {
      vi.mocked(getConfig).mockReturnValue({ ...mockConfig, maxLength: 42 });
      await runCli(
        "translate",
        dummySrtPath,
        "--max-length",
        value,
        "--max-duration",
        value,
        "--no-cache",
      );
      expect(reflowSrtEntries).toHaveBeenCalledWith(expect.anything(), {
        maxLength: value === "12.7" ? 12 : 42,
        maxDuration: value === "12.7" ? 12 : undefined,
      });
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  describe("localized command output", () => {
    let errorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
      errorSpy.mockRestore();
      vi.mocked(getConfig).mockReturnValue(mockConfig);
    });

    function output(): string {
      return stripVTControlCharacters(
        logSpy.mock.calls.map(([text]: unknown[]) => String(text)).join("\n"),
      );
    }

    describe.each([false, true])("update success notices (verbose: %s)", (verbose) => {
      it.each([
        { check: true, alreadyLatest: true, lang: "en" },
        { check: false, alreadyLatest: true, lang: "ja" },
        { check: false, alreadyLatest: false, lang: "en" },
      ])(
        "shows success for $check / $alreadyLatest in $lang",
        async ({ check, alreadyLatest, lang }) => {
          const { checkUpdate, isStandaloneBinary, performSelfUpdate } = await import(
            "./updater.js"
          );
          vi.mocked(isStandaloneBinary).mockReturnValueOnce(true);
          vi.mocked(checkUpdate).mockResolvedValueOnce({
            updateAvailable: false,
            currentVersion: getCurrentVersion(),
            latestVersion: getCurrentVersion(),
            updateCommand: "vsub update",
          });
          vi.mocked(performSelfUpdate).mockResolvedValueOnce({
            success: true,
            alreadyLatest,
            previousVersion: getCurrentVersion(),
            newVersion: "9.9.9",
            binaryPath: "vsub.exe",
            releaseUrl: "https://example.com/release",
          });
          const spinner = ui.createSpinner("", { isSilent: true });
          const succeed = vi.spyOn(spinner, "succeed");
          const createSpinner = vi.spyOn(ui, "createSpinner").mockReturnValue(spinner);
          try {
            await runCli(
              "update",
              ...(check ? ["--check"] : []),
              ...(verbose ? ["--verbose"] : []),
              "-l",
              lang,
            );
            const messages = getI18n(lang).update;
            const text = alreadyLatest
              ? messages.alreadyLatest(getCurrentVersion())
              : messages.successTitle;
            if (verbose) {
              expect(
                errorSpy.mock.calls.map(([line]: unknown[]) =>
                  stripVTControlCharacters(String(line)),
                ),
              ).toEqual([`✔ ${text}`]);
              expect(succeed).not.toHaveBeenCalled();
            } else {
              expect(succeed).toHaveBeenCalledExactlyOnceWith(text);
              expect(errorSpy).not.toHaveBeenCalled();
            }
            expect(exitSpy).not.toHaveBeenCalled();
            if (!alreadyLatest) expect(output()).toContain("9.9.9");
          } finally {
            createSpinner.mockRestore();
            vi.mocked(checkUpdate).mockReset();
            vi.mocked(performSelfUpdate).mockReset();
          }
        },
      );
    });

    describe.each(["en", "ja"] as const)("%s failure notices", (lang) => {
      it.each([false, true])(
        "keeps the translate failure before the hint and stack (verbose: %s)",
        async (verbose) => {
          const spinner = ui.createSpinner("", { isSilent: true });
          const fail = vi.spyOn(spinner, "fail");
          const createSpinner = vi.spyOn(ui, "createSpinner").mockReturnValue(spinner);
          const error = new TranslationStoppedError(new Error("Unavailable"), "ja", 1, 3);
          vi.mocked(translateSrtEntries).mockRejectedValueOnce(error);
          try {
            await runCli(
              "translate",
              dummySrtPath,
              "--no-cache",
              "-l",
              lang,
              ...(verbose ? ["--verbose"] : []),
            );
            const text = getI18n(lang).pipeline.errorOccurred(error.message);
            const lines = errorSpy.mock.calls.map(([line]: unknown[]) =>
              stripVTControlCharacters(String(line)),
            );
            if (verbose) {
              expect(lines).toEqual([
                "[Gemini API] Text generation: model gemini-3.8-flash, thinkingLevel=LOW (default)",
                `✖ ${text}`,
                getTranslationResumeHint(error, lang),
                error.stack,
              ]);
              expect(fail).not.toHaveBeenCalled();
            } else {
              expect(fail).toHaveBeenCalledExactlyOnceWith(text);
              expect(lines).toEqual([getTranslationResumeHint(error, lang)]);
            }
            expect(exitSpy).toHaveBeenCalledExactlyOnceWith(1);
          } finally {
            createSpinner.mockRestore();
          }
        },
      );

      it.each(["burn", "embed", "update"] as const)(
        "prints the %s failure when verbose",
        async (command) => {
          if (command === "update") {
            const { isStandaloneBinary, performSelfUpdate } = await import("./updater.js");
            vi.mocked(isStandaloneBinary).mockReturnValueOnce(true);
            vi.mocked(performSelfUpdate).mockRejectedValueOnce(new Error("Unavailable"));
          }
          // Missing input deterministically exercises the burn/embed catch before ffmpeg runs.
          const missing = path.join(tmpDir, "missing.mp4");
          await runCli(
            command,
            ...(command === "update" ? [] : [missing, dummySrtPath]),
            "--verbose",
            "-l",
            lang,
          );
          const lines = errorSpy.mock.calls.map(([line]: unknown[]) =>
            stripVTControlCharacters(String(line)),
          );
          expect(lines[0]).toBe(
            command === "update"
              ? "✖ Unavailable"
              : `✖ ${getI18n(lang).pipeline.errorOccurred(getI18n(lang)[command].videoNotFound(missing))}`,
          );
          expect(exitSpy).toHaveBeenCalledExactlyOnceWith(1);
        },
      );
    });

    it.each([true, false])(
      "prints the media checkpoint hint immediately after the failure (stopped: %s)",
      async (stopped) => {
        const error = stopped
          ? new TranslationStoppedError(new Error("Unavailable"), "ja", 1, 3)
          : new Error("Unavailable");
        vi.mocked(processMediaPipeline).mockRejectedValueOnce(error);
        await runCli(dummyVideoPath);
        const lines: string[] = errorSpy.mock.calls.flat().map(String).join("\n").split("\n");
        const index = lines.findIndex((line) =>
          line.includes("An error occurred during processing: Unavailable"),
        );
        expect(index).toBeGreaterThanOrEqual(0);
        if (stopped) expect(lines[index + 1]).toBe(getTranslationResumeHint(error, "en"));
        else expect(lines.join("\n")).not.toContain("Run the same command");
        expect(exitSpy).toHaveBeenCalledWith(1);
      },
    );

    function expectAlignedRows(): void {
      const rows = output()
        .split("\n")
        .filter((line) => line.includes(" : "));
      expect(rows.length).toBeGreaterThan(1);
      expect(new Set(rows.map((line) => ui.displayWidth(line.split(" : ")[0] ?? ""))).size).toBe(1);
    }

    it.each([
      { args: ["-l", "ja", "config", "show"], explicit: true },
      { args: ["config", "show", "-l", "ja"], explicit: true },
      { args: ["config", "show", "--lang", "ja"], explicit: true },
      { args: ["config", "show"], explicit: false },
    ])("localizes config show with $args", async ({ args, explicit }) => {
      vi.mocked(getConfig).mockReturnValue({
        ...mockConfig,
        lang: explicit ? "en" : "ja",
        groqApiKey: "",
        geminiApiKey: "",
        openrouterApiKey: "",
      });
      await runCli(...args);
      for (const text of ["📁 設定ファイル:", "表示言語", "(未設定)", "有効"]) {
        expect(output()).toContain(text);
      }
      expect(output()).not.toMatch(/Display Language|Not configured/);
      expectAlignedRows();
    });

    describe.each(["en", "ja"] as const)("config show widths in %s", (lang) => {
      it.each([false, true])("uses only displayed labels (long model: %s)", async (longModel) => {
        vi.mocked(getConfig).mockReturnValue({
          ...mockConfig,
          groqApiKey: "",
          geminiApiKey: "",
          openrouterApiKey: "",
          ...(longModel ? { openrouterSttModel: "test-stt-model" } : {}),
        });
        await runCli("config", "show", "-l", lang);
        const rows = output()
          .split("\n")
          .filter((line) => line.includes(" : "));
        const labels = rows.map((line) => line.split(" : ")[0] ?? "");
        const expected = Math.max(...labels.map((label) => ui.displayWidth(label.trimEnd()))) + 1;
        expect(labels.length).toBeGreaterThan(1);
        for (const label of labels) expect(ui.displayWidth(label) + 1).toBe(expected);
        const modelLabel = getI18n(lang).config.showLabels.openrouterSttModel;
        expect(output().includes(modelLabel)).toBe(longModel);
      });
    });

    it.each([
      { args: ["config", "path"], text: "設定ファイルのパス:" },
      { args: ["cache", "path"], text: "キャッシュのフォルダ:" },
      { args: ["cache", "stats"], text: "ファイル数 : 0 件" },
      { args: ["cache", "clean"], text: "キャッシュのファイルを 0 件消しました" },
    ])("localizes $args", async ({ args, text }) => {
      await runCli("-l", "ja", ...args, ...(args[0] === "cache" ? ["--cache-dir", tmpDir] : []));
      expect(output()).toContain(text);
      if (args[1] === "stats") expectAlignedRows();
    });

    it("localizes config path with a trailing language option", async () => {
      await runCli("config", "path", "-l", "ja");
      expect(stripVTControlCharacters(output())).toContain("設定ファイルのパス:");
    });

    it("accepts hidden global options on every leaf command", () => {
      function checkLeaves(command: ReturnType<typeof createProgram>): void {
        if (command.commands.length > 0) {
          for (const child of command.commands) checkLeaves(child);
          return;
        }
        expect(
          command.options.map((option) => option.long),
          command.name(),
        ).toContain("--lang");
        expect(
          command.options.map((option) => option.long),
          command.name(),
        ).toContain("--no-update-check");
      }
      checkLeaves(createProgram());
    });

    it("keeps the language option hidden in config show help", () => {
      const config = createProgram().commands.find((command) => command.name() === "config");
      const show = config?.commands.find((command) => command.name() === "show");
      expect(show).toBeDefined();
      const help = stripVTControlCharacters(show?.helpInformation() ?? "");
      expect(help).not.toContain("--lang");
      expect(help).not.toContain("-l,");
    });

    it.each(["en", "ja"] as const)("aligns cache stats in %s", async (lang) => {
      await runCli("-l", lang, "cache", "stats", "--cache-dir", tmpDir);
      expectAlignedRows();
      expect(output()).toContain(
        lang === "ja" ? "📁 キャッシュのフォルダ:" : "📁 Cache Directory:",
      );
    });

    it("uses the saved language for config set guidance and invalid language errors", async () => {
      vi.mocked(getConfig).mockReturnValue({ ...mockConfig, lang: "ja" });
      await runCli("config", "set");
      expect(output()).toContain("保存する設定を指定してください");
      await runCli("config", "set", "--lang", "xx");
      expect(errorSpy.mock.calls.flat().join("\n")).toContain("表示言語が正しくありません");
      expect(saveGlobalConfig).not.toHaveBeenCalled();
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it("uses the newly selected language for the save confirmation", async () => {
      await runCli("config", "set", "--lang", "ja", "--max-length", "40");
      expect(output()).toContain("✅ 設定を保存しました:");
      expect(saveGlobalConfig).toHaveBeenCalledWith(
        expect.objectContaining({ lang: "ja", maxLength: 40 }),
        expect.anything(),
      );
    });

    it.each([
      { command: "chapters", text: "サポートされていないチャプターの形式です" },
      { command: "summarize", text: "サポートされていない要約の形式です" },
    ])("localizes invalid $command formats", async ({ command, text }) => {
      await runCli("-l", "ja", command, dummySrtPath, "-f", "xxx");
      expect(errorSpy.mock.calls.flat().join("\n")).toContain(text);
      expect(exitSpy).toHaveBeenCalledWith(1);
    });
  });

  it("passes mediaFile, targetLang, and format to processMediaPipeline", async () => {
    await runCli("video.mp4", "-t", "en", "-f", "srt,vtt");

    expect(processMediaPipeline).toHaveBeenCalledTimes(1);
    expect(processMediaPipeline).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaFile: "video.mp4",
        targetLang: "en",
        format: "srt,vtt",
      }),
    );
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it("passes targets and targetLang to runBatchPipeline", async () => {
    await runCli("batch", "./videos", "-t", "en");

    expect(runBatchPipeline).toHaveBeenCalledTimes(1);
    expect(runBatchPipeline).toHaveBeenCalledWith(
      expect.objectContaining({
        targets: ["./videos"],
        targetLang: "en",
      }),
    );
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it("passes inputFile and targetLang to processChaptersPipeline", async () => {
    await runCli("chapters", "a.srt", "-t", "en", "-f", "txt");

    expect(processChaptersPipeline).toHaveBeenCalledTimes(1);
    expect(processChaptersPipeline).toHaveBeenCalledWith(
      expect.objectContaining({
        inputFile: "a.srt",
        targetLang: "en",
      }),
    );
    expect(exitSpy).not.toHaveBeenCalled();
  });

  describe.each([
    {
      subcommand: "chapters",
      args: ["chapters", "a.srt"],
      getMock: () => processChaptersPipeline,
      expected: { format: "txt", targetLang: undefined },
    },
    {
      subcommand: "summarize",
      args: ["summarize", "a.srt"],
      getMock: () => processSummaryPipeline,
      expected: { format: "md", targetLang: undefined },
    },
  ])("$subcommand default options", ({ args, getMock, expected }) => {
    it("uses subcommand defaults instead of root defaults", async () => {
      await runCli(...args);
      expect(getMock()).toHaveBeenCalledTimes(1);
      expect(getMock()).toHaveBeenCalledWith(expect.objectContaining(expected));
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  describe.each([
    {
      command: "main",
      args: ["video.mp4"],
      getMock: () => processMediaPipeline,
    },
    {
      command: "batch",
      args: ["batch", "./videos"],
      getMock: () => runBatchPipeline,
    },
  ])("$command default targetLang", ({ args, getMock }) => {
    it("passes undefined targetLang when -t is omitted", async () => {
      await runCli(...args);
      expect(getMock()).toHaveBeenCalledTimes(1);
      expect(vi.mocked(getMock()).mock.calls[0]?.[0]?.targetLang).toBeUndefined();
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  describe("translate default target language", () => {
    afterEach(() => {
      vi.mocked(getConfig).mockReturnValue(mockConfig);
    });

    it.each([
      { configTargetLang: "es", args: ["translate", "sample.srt"], expected: "es" },
      { configTargetLang: "es", args: ["translate", "sample.srt", "-t", "fr"], expected: "fr" },
      { configTargetLang: undefined, args: ["translate", "sample.srt"], expected: "ja" },
    ])(
      "passes $expected to translateSrtEntries (config: $configTargetLang, args: $args)",
      async ({ configTargetLang, args, expected }) => {
        if (configTargetLang) {
          vi.mocked(getConfig).mockReturnValue({
            ...mockConfig,
            targetLang: configTargetLang,
          });
        } else {
          vi.mocked(getConfig).mockReturnValue(mockConfig);
        }

        const resolvedArgs = args.map((arg) => (arg === "sample.srt" ? dummySrtPath : arg));
        await runCli(...resolvedArgs);

        expect(vi.mocked(translateSrtEntries).mock.calls[0]?.[1]).toBe(expected);
        expect(exitSpy).not.toHaveBeenCalled();
      },
    );
  });

  describe("verbose stdout reflow", () => {
    it.each(["translate", "main"])("writes only the subtitle result for %s", async (command) => {
      const content =
        "1\n00:00:00,000 --> 00:00:10,000\nThis is a deliberately long dummy subtitle line with several words.\n";
      fs.writeFileSync(dummySrtPath, content);
      const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
      const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        if (command === "translate") {
          await runCli(
            "translate",
            dummySrtPath,
            "--stdout",
            "--verbose",
            "--no-cache",
            "--max-length",
            "12",
          );
        } else {
          const actual = await vi.importActual<typeof import("./pipeline.js")>("./pipeline.js");
          vi.mocked(processMediaPipeline).mockImplementationOnce(actual.processMediaPipeline);
          vi.mocked(loadMediaCache).mockReturnValueOnce({
            version: 2,
            mediaPath: dummyVideoPath,
            mediaSize: 0,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            transcription: {
              entries: parseSrt(content),
              detectedLanguage: "en",
              createdAt: Date.now(),
            },
          });
          await runCli(
            dummyVideoPath,
            "--stdout",
            "--verbose",
            "--no-translate",
            "--max-length",
            "12",
            "--stt-provider",
            "groq",
          );
        }
        const entries = reflowSrtEntries(parseSrt(content), { maxLength: 12 });
        expect(entries.length).toBeGreaterThan(1);
        expect(stdout).toHaveBeenCalledExactlyOnceWith(stringifySrt(entries));
        expect(logSpy).not.toHaveBeenCalled();
        expect(stderr.mock.calls.map(([line]) => stripVTControlCharacters(String(line)))).toContain(
          `[Reflow] Adjusted subtitle segments: 1 -> ${entries.length} entries`,
        );
        expect(exitSpy).not.toHaveBeenCalled();
      } finally {
        stdout.mockRestore();
        stderr.mockRestore();
      }
    });
  });

  const subcommandOptionCases = [
    {
      name: "batch dir -o out passes outputDir",
      getArgs: () => ["batch", "videos", "-o", "out"],
      assert: () => {
        expect(runBatchPipeline).toHaveBeenCalledWith(
          expect.objectContaining({ outputDir: "out" }),
        );
      },
    },
    {
      name: "config set passes options without being swallowed by root",
      getArgs: () => [
        "config",
        "set",
        "--lang",
        "ja",
        "--prompt",
        "p",
        "--gemini-model",
        "m",
        "--concurrency",
        "4",
      ],
      assert: () => {
        expect(saveGlobalConfig).toHaveBeenCalledWith(
          expect.objectContaining({
            lang: "ja",
            prompt: "p",
            geminiModel: "m",
            concurrency: 4,
          }),
          expect.anything(),
        );
      },
    },
    {
      name: "cache stats --cache-dir passes directory",
      getArgs: () => ["cache", "stats", "--cache-dir", tmpDir],
      assert: () => {
        expect(getCacheStats).toHaveBeenCalledWith(tmpDir);
      },
    },
    {
      name: "update -f does not fail with missing argument",
      getArgs: () => ["update", "-f"],
      assert: () => {
        // Just verify it doesn't fail
      },
    },
    {
      name: "translate <srt> -t en passes target language",
      getArgs: () => ["translate", dummySrtPath, "-t", "en"],
      assert: () => {
        expect(vi.mocked(translateSrtEntries).mock.calls[0]?.[1]).toBe("en");
      },
    },
  ];

  describe.each(subcommandOptionCases)("$name", ({ getArgs, assert }) => {
    it("executes without error and passes options to target handler", async () => {
      await runCli(...getArgs());
      assert();
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  describe("save failure handling", () => {
    let errorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
      errorSpy.mockRestore();
    });

    function errorOutput(): string {
      return errorSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");
    }

    it("config set exits with code 1 and no success message when saving fails", async () => {
      vi.mocked(saveGlobalConfig).mockImplementationOnce(() => {
        throw new Error("dummy unreadable config");
      });
      await runCli("config", "set", "--gemini-model", "m");

      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(errorOutput()).toContain("dummy unreadable config");
      const logged = logSpy.mock.calls.map((call: unknown[]) => String(call[0])).join("\n");
      expect(logged).not.toContain("Configuration updated and saved");
    });

    it.each([
      { name: "init", args: ["init"] },
      { name: "config init", args: ["config", "init"] },
    ])("$name exits with code 1 when the wizard fails", async ({ args }) => {
      vi.mocked(runInitWizard).mockRejectedValueOnce(new Error("dummy wizard failure"));
      await expect(runCli(...args)).resolves.toBeUndefined();

      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(errorOutput()).toContain("dummy wizard failure");
    });
  });

  describe("global option placement", () => {
    it.each([
      {
        position: "after subcommand",
        args: ["chapters", "a.srt", "-f", "txt", "--lang", "ja"],
      },
      {
        position: "before subcommand",
        args: ["--lang", "ja", "chapters", "a.srt", "-f", "txt"],
      },
    ])("--lang ja specified $position", async ({ args }) => {
      await runCli(...args);
      expect(processChaptersPipeline).toHaveBeenCalledWith(expect.objectContaining({ lang: "ja" }));
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("--no-update-check specified before subcommand", async () => {
      await runCli("--no-update-check", "chapters", "a.srt", "-f", "txt");
      expect(notifyUpdateIfAvailable).toHaveBeenCalledWith(
        expect.objectContaining({ disableUpdateCheck: true }),
      );
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  const pipelineCases = [
    {
      flag: "--no-cache",
      prop: "noCache" as const,
      command: "main",
      args: ["video.mp4"],
      getMock: () => processMediaPipeline,
    },
    {
      flag: "--no-cache",
      prop: "noCache" as const,
      command: "batch",
      args: ["batch", "videos"],
      getMock: () => runBatchPipeline,
    },
    {
      flag: "--no-cache",
      prop: "noCache" as const,
      command: "chapters",
      args: ["chapters", "a.srt", "-f", "txt"],
      getMock: () => processChaptersPipeline,
    },
    {
      flag: "--no-cache",
      prop: "noCache" as const,
      command: "summarize",
      args: ["summarize", "a.srt", "-f", "md"],
      getMock: () => processSummaryPipeline,
    },
    {
      flag: "--no-translate",
      prop: "noTranslate" as const,
      command: "main",
      args: ["video.mp4"],
      getMock: () => processMediaPipeline,
    },
    {
      flag: "--no-translate",
      prop: "noTranslate" as const,
      command: "batch",
      args: ["batch", "videos"],
      getMock: () => runBatchPipeline,
    },
    {
      flag: "--no-reflow",
      prop: "noReflow" as const,
      command: "main",
      args: ["video.mp4"],
      getMock: () => processMediaPipeline,
    },
    {
      flag: "--no-reflow",
      prop: "noReflow" as const,
      command: "batch",
      args: ["batch", "videos"],
      getMock: () => runBatchPipeline,
    },
    {
      flag: "--refine",
      prop: "refine" as const,
      command: "main",
      args: ["video.mp4"],
      getMock: () => processMediaPipeline,
    },
    {
      flag: "--refine",
      prop: "refine" as const,
      command: "batch",
      args: ["batch", "videos"],
      getMock: () => runBatchPipeline,
    },
  ];

  describe.each(pipelineCases)("$command $flag", ({ flag, prop, args, getMock }) => {
    it("passes truthy option when flag is specified", async () => {
      await runCli(...args, flag);
      const mock = vi.mocked(getMock());
      expect(mock).toHaveBeenCalledTimes(1);
      expect(mock).toHaveBeenCalledWith(expect.objectContaining({ [prop]: true }));
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("does not set truthy option when flag is omitted", async () => {
      await runCli(...args);
      const mock = vi.mocked(getMock());
      expect(mock).toHaveBeenCalledTimes(1);
      const optionsWithout = (mock.mock.calls[0]?.[0] ?? {}) as Record<string, unknown>;
      expect(optionsWithout[prop]).toBeFalsy();
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  describe.each([
    { command: "main", args: ["video.mp4"], getMock: () => processMediaPipeline },
    { command: "batch", args: ["batch", "videos"], getMock: () => runBatchPipeline },
  ])("$command refinement flags", ({ args, getMock }) => {
    it.each([
      { flags: [], expected: undefined },
      { flags: ["--refine"], expected: true },
      { flags: ["--no-refine"], expected: false },
      { flags: ["--refine", "--no-refine"], expected: false },
      { flags: ["--no-refine", "--refine"], expected: true },
    ])("passes $flags as $expected", async ({ flags, expected }) => {
      await runCli(...args, ...flags);
      const mock = vi.mocked(getMock());
      expect(mock).toHaveBeenCalledTimes(1);
      expect(mock.mock.calls[0]?.[0].refine).toBe(expected);
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  describe.each([
    { name: "chapters", pipeline: processChaptersPipeline },
    { name: "summarize", pipeline: processSummaryPipeline },
  ])("$name refinement flags", ({ name, pipeline }) => {
    it.each([
      { flags: [], expected: undefined },
      { flags: ["--refine"], expected: true },
      { flags: ["--no-refine"], expected: false },
      { flags: ["--refine", "--no-refine"], expected: false },
      { flags: ["--no-refine", "--refine"], expected: true },
    ])("forwards $flags as $expected", async ({ flags, expected }) => {
      await runCli(name, dummyVideoPath, ...flags);
      expect(vi.mocked(pipeline).mock.calls[0]?.[0].refine).toBe(expected);
    });
  });

  it.each(["translate", "chapters", "summarize", "config"])(
    "documents refinement in %s help",
    (name) => {
      const command = createProgram().commands.find((command) => command.name() === name);
      const help =
        name === "config"
          ? command?.commands.find((command) => command.name() === "set")?.helpInformation()
          : command?.helpInformation();
      const text = stripVTControlCharacters(help ?? "").replace(/\s+/g, " ");
      if (name === "config") {
        expect(text).toContain(
          "Refine the transcript with the text generation model by default in the main command, batch, translate, chapters, and summarize (true/false)",
        );
      } else {
        expect(text).toContain(
          name === "translate"
            ? "before translation (default: VSUB_REFINE, config, or off; uses --glossary, --prompt, and --context; timing and line count are kept)"
            : `before ${name === "chapters" ? "generating chapters" : "summarizing"} (default: VSUB_REFINE, config, or off; uses --glossary; timing and line count are kept)`,
        );
        expect(text).toContain(
          name === "translate"
            ? "Do not refine the subtitle text, even if VSUB_REFINE or the config turns it on"
            : "Do not refine the transcript, even if VSUB_REFINE or the config turns it on",
        );
      }
    },
  );

  describe("translate flags", () => {
    it.each([false, true])(
      "logs text generation once for translate (verbose: %s)",
      async (verbose) => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const create = vi.spyOn(selectModule, "createTextModel");
        try {
          await runCli(
            "translate",
            dummySrtPath,
            "--refine",
            "--auto-context",
            "--no-cache",
            "--stdout",
            "--llm-reasoning-effort",
            " Medium ",
            ...(verbose ? ["--verbose"] : []),
          );
          const lines = error.mock.calls
            .map(([line]) => stripVTControlCharacters(String(line)))
            .filter((line) => line.includes("Text generation:"));
          expect(lines).toEqual(
            verbose
              ? [
                  "[Gemini API] Text generation: model gemini-3.8-flash, thinkingLevel=MEDIUM (from --llm-reasoning-effort)",
                ]
              : [],
          );
          expect(create).toHaveBeenCalledTimes(1);
          expect(exitSpy).not.toHaveBeenCalled();
        } finally {
          create.mockRestore();
          error.mockRestore();
        }
      },
    );
    describe("translate refinement", () => {
      const originalEnv = process.env;
      beforeEach(() => {
        process.env = { ...originalEnv };
        isolateConfigAndEnv(tmpDir);
        vi.mocked(refineSrtEntries).mockImplementation(async (entries) => ({
          entries: entries.map((entry) => ({ ...entry, text: `Corrected ${entry.text}` })),
          fallbackChunks: 0,
          totalChunks: 1,
        }));
      });

      afterEach(() => {
        process.env = originalEnv;
        vi.mocked(getConfig).mockReturnValue(mockConfig);
        vi.mocked(loadMediaCache).mockReturnValue(null);
        vi.restoreAllMocks();
      });

      it.each([false, true])(
        "refines before translation, scene notes and bilingual stdout (no reflow: %s)",
        async (noReflow) => {
          fs.writeFileSync(
            dummySrtPath,
            "1\n00:00:01,000 --> 00:00:06,000\nFirst subtitle sentence. Second subtitle sentence.\n",
          );
          const input = fs.readFileSync(dummySrtPath, "utf8");
          const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
          const create = vi.spyOn(selectModule, "createTextModel");
          vi.mocked(translateSrtEntries).mockImplementationOnce(async (entries) =>
            entries.map((entry) => ({ ...entry, text: "Translated text" })),
          );
          const glossary = JSON.stringify({ ja: { World: "世界" }, en: { World: "World" } });
          await runCli(
            "translate",
            dummySrtPath,
            "--refine",
            "--stdout",
            "--bilingual",
            "--auto-context",
            "--prompt",
            " Notes ",
            "--context",
            "Background",
            "--glossary",
            glossary,
            "--concurrency",
            "2",
            "--max-length",
            "24",
            ...(noReflow ? ["--no-reflow"] : []),
          );
          expect(exitSpy).not.toHaveBeenCalled();
          const source = noReflow
            ? parseSrt(input)
            : vi.mocked(reflowSrtEntries).mock.results[0]?.value;
          expect(vi.mocked(refineSrtEntries).mock.calls[0]?.[0]).toEqual(source);
          expect(vi.mocked(refineSrtEntries).mock.calls[0]?.[4]).toMatchObject({
            notes: "Notes",
            contextNotes: "Background",
            glossary: { World: "世界" },
            concurrency: 2,
          });
          expect(vi.mocked(refineSrtEntries).mock.calls[0]?.[4]?.language).toBeUndefined();
          const corrected = source.map((entry: ReturnType<typeof parseSrt>[number]) => ({
            ...entry,
            text: `Corrected ${entry.text}`,
          }));
          expect(vi.mocked(translateSrtEntries).mock.calls[0]?.[0]).toEqual(corrected);
          expect(create).toHaveBeenCalledTimes(1);
          const written = stdout.mock.calls.map(([text]) => String(text)).join("");
          expect(written).toContain(`${corrected[0]?.text}\nTranslated text`);
          expect(fs.readFileSync(dummySrtPath, "utf8")).toBe(input);
          vi.mocked(translateSrtEntries).mockImplementationOnce(async (entries) =>
            entries.map((entry) => ({ ...entry, text: "Translated text" })),
          );
          await runCli(
            "translate",
            dummySrtPath,
            "--refine",
            "--bilingual",
            "--auto-context",
            "--no-cache",
            "--max-length",
            "24",
            ...(noReflow ? ["--no-reflow"] : []),
          );
          expect(vi.mocked(generateSceneNotes).mock.calls[0]?.[0]).toEqual(corrected);
          expect(vi.mocked(refineSrtEntries).mock.calls[1]?.[4]?.contextNotes).toBeUndefined();
          expect(fs.readFileSync(path.join(tmpDir, "sample.ja.bilingual.srt"), "utf8")).toContain(
            `${corrected[0]?.text}\nTranslated text`,
          );
        },
      );

      it("prints the translate refinement result once in verbose mode", async () => {
        const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(process.stdout, "write").mockReturnValue(true);
        await runCli("translate", dummySrtPath, "--refine", "--stdout", "--verbose");
        const lines = stderr.mock.calls.map(([line]) => stripVTControlCharacters(String(line)));
        expect(lines.filter((line) => line.includes("Subtitle text refined"))).toEqual([
          "✔ ✍️ [1/3] Subtitle text refined - 2/2 lines changed",
        ]);
      });

      it("reuses subtitle refinement cache and reports step one progress", async () => {
        const create = vi.spyOn(selectModule, "createTextModel");
        const spinner = ui.createSpinner("", { isSilent: true });
        const succeed = vi.spyOn(spinner, "succeed");
        vi.spyOn(ui, "createSpinner").mockReturnValue(spinner);
        vi.spyOn(process.stdout, "write").mockReturnValue(true);
        await runCli("translate", dummySrtPath, "--refine", "--stdout");
        expect(saveRefinementCache).toHaveBeenCalledTimes(1);
        vi.mocked(loadMediaCache).mockReturnValue({
          version: 2,
          mediaPath: "sample.srt",
          mediaSize: 100,
          createdAt: 1,
          updatedAt: 1,
          refinement: vi.mocked(saveRefinementCache).mock.calls[0]?.[1],
          translations: {
            ja: vi.mocked(saveTranslationCache).mock.calls[0]?.[2] as ReturnType<
              typeof createCachedTranslation
            >,
          },
        });
        await runCli("translate", dummySrtPath, "--refine", "--stdout");
        expect(refineSrtEntries).toHaveBeenCalledTimes(1);
        expect(create).toHaveBeenCalledTimes(1);
        expect(translateSrtEntries).toHaveBeenCalledTimes(1);
        expect(
          succeed.mock.calls.map(([text]) => stripVTControlCharacters(String(text))),
        ).toContain("✍️ [1/3] Subtitle text refined - 2/2 lines changed [⚡ Cached]");
      });

      it.each([
        { config: false, env: undefined, flags: [], expected: 0 },
        { config: true, env: undefined, flags: [], expected: 1 },
        { config: false, env: "1", flags: [], expected: 1 },
        { config: true, env: "1", flags: ["--no-refine"], expected: 0 },
        { config: false, env: undefined, flags: ["--no-refine", "--refine"], expected: 1 },
      ])(
        "resolves refine config $config env $env flags $flags",
        async ({ config, env, flags, expected }) => {
          const actual = await vi.importActual<typeof import("./config.js")>("./config.js");
          actual.saveGlobalConfig({ refine: config, prompt: "Saved instructions" });
          if (env !== undefined) process.env["VSUB_REFINE"] = env;
          const resolved = actual.getConfig();
          vi.mocked(getConfig).mockReturnValue({
            ...mockConfig,
            refine: resolved.refine,
            prompt: resolved.prompt,
          });
          await runCli("translate", dummySrtPath, "--no-cache", ...flags);
          expect(refineSrtEntries).toHaveBeenCalledTimes(expected);
          expect(saveRefinementCache).not.toHaveBeenCalled();
          if (expected)
            expect(vi.mocked(refineSrtEntries).mock.calls[0]?.[4]?.notes).toBe(
              "Saved instructions",
            );
          expect(exitSpy).not.toHaveBeenCalled();
        },
      );
    });

    describe.each([
      {
        flag: "--no-cache",
        assertWithFlag: () => {
          expect(loadMediaCache).not.toHaveBeenCalled();
          expect(saveTranslationCache).not.toHaveBeenCalled();
        },
        assertWithoutFlag: () => {
          expect(loadMediaCache).toHaveBeenCalledTimes(1);
          expect(saveTranslationCache).toHaveBeenCalledTimes(1);
        },
      },
      {
        flag: "--no-reflow",
        assertWithFlag: () => {
          expect(reflowSrtEntries).not.toHaveBeenCalled();
        },
        assertWithoutFlag: () => {
          expect(reflowSrtEntries).toHaveBeenCalled();
        },
      },
    ])("translate $flag", ({ flag, assertWithFlag, assertWithoutFlag }) => {
      it(`respects ${flag} when flag is specified`, async () => {
        await runCli("translate", dummySrtPath, flag);
        assertWithFlag();
        expect(exitSpy).not.toHaveBeenCalled();
      });

      it(`applies default behavior when ${flag} is omitted`, async () => {
        await runCli("translate", dummySrtPath);
        assertWithoutFlag();
        expect(exitSpy).not.toHaveBeenCalled();
      });
    });

    it("passes concurrency from config to translateSrtEntries when --concurrency is omitted", async () => {
      mockConfig.concurrency = 4;
      await runCli("translate", dummySrtPath, "-t", "ja");
      expect(translateSrtEntries).toHaveBeenCalled();
      const callOptions = vi.mocked(translateSrtEntries).mock.calls[0]?.[5];
      expect(callOptions?.concurrency).toBe(4);
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("requires OpenRouter key when --llm-provider openrouter is specified in translate command", async () => {
      const { ensureApiKeys } = await import("./config.js");
      vi.mocked(ensureApiKeys).mockClear();

      await runCli("translate", dummySrtPath, "-t", "ja", "--llm-provider", "openrouter");

      expect(ensureApiKeys).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          requireGemini: false,
          requireOpenRouter: true,
          requireGroq: false,
        }),
      );
    });

    describe("translate translation cache", () => {
      let sourceEntries: ReturnType<typeof parseSrt>;
      const spinnerSucceedSpy = vi.fn();

      function mockCacheWithTranslation(cached: ReturnType<typeof createCachedTranslation>): void {
        vi.mocked(loadMediaCache).mockReturnValue({
          version: 2,
          mediaPath: path.resolve(dummySrtPath),
          mediaSize: 100,
          translations: {
            [cached.targetLang.toLowerCase()]: cached,
          },
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      }

      beforeEach(() => {
        sourceEntries = parseSrt(fs.readFileSync(dummySrtPath, "utf-8"));
        vi.spyOn(ui, "createSpinner").mockReturnValue({
          start: vi.fn().mockReturnThis(),
          succeed: spinnerSucceedSpy.mockReturnThis(),
          fail: vi.fn().mockReturnThis(),
          warn: vi.fn().mockReturnThis(),
          info: vi.fn().mockReturnThis(),
          updateText: vi.fn().mockReturnThis(),
          stop: vi.fn().mockReturnThis(),
        });
      });

      it("rejects common effort before safety checks, keys and progress", async () => {
        const safety = vi.spyOn(safetyModule, "ensureWritableTargets");
        try {
          await runCli("translate", dummySrtPath, "--llm-reasoning-effort", " Bogus ");
          expect(exitSpy).toHaveBeenCalledWith(1);
          expect(safety).not.toHaveBeenCalled();
          expect(ensureApiKeys).not.toHaveBeenCalled();
          expect(vi.mocked(ui.createSpinner).mock.results[0]?.value.start).not.toHaveBeenCalled();
          expect(translateSrtEntries).not.toHaveBeenCalled();
        } finally {
          safety.mockRestore();
        }
      });

      it("caches translate and scene notes using the common effort flag", async () => {
        await runCli(
          "translate",
          dummySrtPath,
          "--overwrite",
          "--llm-reasoning-effort",
          " Medium ",
          "--auto-context",
        );
        expect(saveTranslationCache).toHaveBeenCalledWith(
          dummySrtPath,
          "ja",
          expect.objectContaining({ reasoningEffort: "medium" }),
          undefined,
        );
        expect(translateSrtEntries).toHaveBeenCalledTimes(1);
        const cached = vi.mocked(saveTranslationCache).mock.calls[0]?.[2];
        expect(cached).toBeDefined();
        if (cached) mockCacheWithTranslation(cached);
        await runCli(
          "translate",
          dummySrtPath,
          "--overwrite",
          "--llm-reasoning-effort",
          "medium",
          "--context",
          "Scene notes",
        );
        expect(translateSrtEntries).toHaveBeenCalledTimes(1);
        await runCli(
          "translate",
          dummySrtPath,
          "--overwrite",
          "--llm-reasoning-effort",
          "high",
          "--context",
          "Scene notes",
        );
        expect(translateSrtEntries).toHaveBeenCalledTimes(2);
        expect(exitSpy).not.toHaveBeenCalled();
      });

      afterEach(() => {
        vi.mocked(loadMediaCache).mockReturnValue(null);
        vi.mocked(ui.createSpinner).mockRestore();
        vi.mocked(getConfig).mockReturnValue(mockConfig);
      });

      it.each([false, true])(
        "rejects missing LLM URL before any progress (cached: %s)",
        async (cached) => {
          vi.mocked(getConfig).mockReturnValue({
            ...mockConfig,
            llmProvider: "openai-compatible",
            openaiCompatibleLlmModel: "test-llm",
          });
          if (cached)
            mockCacheWithTranslation(
              createCachedTranslation(
                "ja",
                {
                  provider: "openai-compatible",
                  model: "test-llm",
                  sourceEntries,
                  contextWindowSize: DEFAULT_CONTEXT_WINDOW_SIZE,
                },
                sourceEntries,
              ),
            );
          await runCli("translate", dummySrtPath, "-t", "ja");
          expect(exitSpy).toHaveBeenCalledWith(1);
          expect(logSpy).not.toHaveBeenCalled();
          expect(ui.createSpinner).toHaveBeenCalledOnce();
          expect(vi.mocked(ui.createSpinner).mock.results[0]?.value.start).not.toHaveBeenCalled();
          const spinner = vi.mocked(ui.createSpinner).mock.results[0]?.value;
          expect(stripVTControlCharacters(String(spinner.fail.mock.calls[0]?.[0]))).toContain(
            "VSUB_OPENAI_COMPATIBLE_LLM_BASE_URL",
          );
          expect(translateSrtEntries).not.toHaveBeenCalled();
        },
      );

      it("does not call translateSrtEntries when matching cache exists", async () => {
        const cached = createCachedTranslation(
          "ja",
          {
            sourceEntries,
            model: DEFAULT_GEMINI_MODEL,
            contextWindowSize: DEFAULT_CONTEXT_WINDOW_SIZE,
          },
          sourceEntries.map((e) => ({ ...e, text: `訳: ${e.text}` })),
        );
        mockCacheWithTranslation(cached);

        await runCli("translate", dummySrtPath, "-t", "ja");

        expect(translateSrtEntries).not.toHaveBeenCalled();
        expect(exitSpy).not.toHaveBeenCalled();
        expect(spinnerSucceedSpy).toHaveBeenCalledWith(
          "🌐 [2/3] Gemini translation complete (JA) - 2 lines [⚡ Cached]",
        );
      });

      it("calls translateSrtEntries when prompt was specified in cache but omitted in CLI run", async () => {
        const cached = createCachedTranslation(
          "ja",
          {
            sourceEntries,
            prompt: "Polite prompt",
            contextWindowSize: DEFAULT_CONTEXT_WINDOW_SIZE,
          },
          sourceEntries.map((e) => ({ ...e, text: `訳: ${e.text}` })),
        );
        mockCacheWithTranslation(cached);

        await runCli("translate", dummySrtPath, "-t", "ja");

        expect(translateSrtEntries).toHaveBeenCalledTimes(1);
        expect(exitSpy).not.toHaveBeenCalled();
      });

      it("calls translateSrtEntries when contextWindow was specified in cache but omitted in CLI run", async () => {
        const cached = createCachedTranslation(
          "ja",
          { sourceEntries, contextWindowSize: 2 },
          sourceEntries.map((e) => ({ ...e, text: `訳: ${e.text}` })),
        );
        mockCacheWithTranslation(cached);

        await runCli("translate", dummySrtPath, "-t", "ja");

        expect(translateSrtEntries).toHaveBeenCalledTimes(1);
        expect(exitSpy).not.toHaveBeenCalled();
      });

      it("saves translation cache with sourceHash matching computeEntriesHash of translated entries", async () => {
        await runCli("translate", dummySrtPath, "-t", "ja");
        expect(spinnerSucceedSpy).toHaveBeenCalledWith(
          "🌐 [2/3] Gemini translation complete (JA) - 2 lines",
        );

        expect(translateSrtEntries).toHaveBeenCalledTimes(1);
        const passedEntries = vi.mocked(translateSrtEntries).mock.calls[0]?.[0] as ReturnType<
          typeof parseSrt
        >;
        expect(saveTranslationCache).toHaveBeenCalledTimes(1);

        const savedData = vi.mocked(saveTranslationCache).mock.calls[0]?.[2];
        expect(savedData).toBeDefined();
        expect(savedData?.sourceHash).toBe(computeEntriesHash(passedEntries));
        expect(exitSpy).not.toHaveBeenCalled();
      });
    });

    describe("translate --cache-dir", () => {
      let defaultCacheDir: string;
      let customCacheDir: string;
      let originalCacheDirEnv: string | undefined;

      function hasCacheFiles(dir: string): boolean {
        return fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith(".json"));
      }

      async function runTranslate(withCacheDir: boolean): Promise<void> {
        const args = ["translate", dummySrtPath, "-t", "ja", "-w"];
        if (withCacheDir) {
          args.push("--cache-dir", customCacheDir);
        }
        await runCli(...args);
      }

      beforeEach(async () => {
        defaultCacheDir = path.join(tmpDir, "default-cache");
        customCacheDir = path.join(tmpDir, "custom-cache");
        originalCacheDirEnv = process.env["VSUB_CACHE_DIR"];
        process.env["VSUB_CACHE_DIR"] = defaultCacheDir;

        const actual = await vi.importActual<typeof import("./cache.js")>("./cache.js");
        vi.mocked(loadMediaCache).mockImplementation(actual.loadMediaCache);
        vi.mocked(saveTranslationCache).mockImplementation(actual.saveTranslationCache);
      });

      afterEach(() => {
        if (originalCacheDirEnv === undefined) {
          delete process.env["VSUB_CACHE_DIR"];
        } else {
          process.env["VSUB_CACHE_DIR"] = originalCacheDirEnv;
        }
        vi.mocked(loadMediaCache).mockReset().mockReturnValue(null);
        vi.mocked(saveTranslationCache).mockReset();
      });

      it("writes to and reads from the custom directory, and ignores it when omitted", async () => {
        await runTranslate(true);
        expect(exitSpy).not.toHaveBeenCalled();
        expect(translateSrtEntries).toHaveBeenCalledTimes(1);
        expect(hasCacheFiles(customCacheDir)).toBe(true);
        expect(hasCacheFiles(defaultCacheDir)).toBe(false);

        vi.mocked(translateSrtEntries).mockClear();
        await runTranslate(true);
        expect(exitSpy).not.toHaveBeenCalled();
        expect(translateSrtEntries).not.toHaveBeenCalled();

        await runTranslate(false);
        expect(translateSrtEntries).toHaveBeenCalledTimes(1);
        expect(hasCacheFiles(defaultCacheDir)).toBe(true);
      });
    });
  });

  const updateCheckCases = [
    { command: "main", getArgs: () => ["video.mp4"] },
    { command: "batch", getArgs: () => ["batch", "videos"] },
    { command: "translate", getArgs: () => ["translate", dummySrtPath] },
    { command: "chapters", getArgs: () => ["chapters", "a.srt", "-f", "txt"] },
    { command: "summarize", getArgs: () => ["summarize", "a.srt", "-f", "md"] },
    { command: "burn", getArgs: () => ["burn", dummyVideoPath, dummySrtPath] },
    { command: "embed", getArgs: () => ["embed", dummyVideoPath, dummySrtPath] },
  ];

  describe.each(updateCheckCases)("$command --no-update-check", ({ getArgs }) => {
    it("passes disableUpdateCheck: true when --no-update-check is specified", async () => {
      await runCli(...getArgs(), "--no-update-check");
      expect(notifyUpdateIfAvailable).toHaveBeenCalledTimes(1);
      expect(notifyUpdateIfAvailable).toHaveBeenCalledWith(
        expect.objectContaining({ disableUpdateCheck: true }),
      );
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("passes disableUpdateCheck: false when --no-update-check is omitted", async () => {
      await runCli(...getArgs());
      expect(notifyUpdateIfAvailable).toHaveBeenCalledTimes(1);
      expect(notifyUpdateIfAvailable).toHaveBeenCalledWith(
        expect.objectContaining({ disableUpdateCheck: false }),
      );
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  describe("init --lang", () => {
    it.each([false, true])("shows the language option in init help (config alias: %s)", (alias) => {
      const program = createProgram();
      const parent = alias
        ? program.commands.find((command) => command.name() === "config")
        : program;
      const init = parent?.commands.find((command) => command.name() === "init");
      expect(init).toBeDefined();
      const help = stripVTControlCharacters(init?.helpInformation() ?? "");
      expect(help).toContain("-l, --lang <lang>");
      expect(help).toContain("UI display language (en, ja)");
      expect(help).not.toContain("--no-update-check");
    });

    const initLangCases: Array<{
      name: string;
      args: string[];
      expectedLang: string | undefined;
    }> = [
      { name: "vsub --lang en init", args: ["--lang", "en", "init"], expectedLang: "en" },
      {
        name: "vsub --lang en config init",
        args: ["--lang", "en", "config", "init"],
        expectedLang: "en",
      },
      { name: "vsub init --lang en", args: ["init", "--lang", "en"], expectedLang: "en" },
      {
        name: "vsub config init --lang en",
        args: ["config", "init", "--lang", "en"],
        expectedLang: "en",
      },
      { name: "vsub init --lang ja-JP", args: ["init", "--lang", "ja-JP"], expectedLang: "ja" },
      { name: "vsub init --lang xx", args: ["init", "--lang", "xx"], expectedLang: undefined },
      { name: "vsub init (no --lang)", args: ["init"], expectedLang: undefined },
      { name: "vsub config init (no --lang)", args: ["config", "init"], expectedLang: undefined },
    ];

    it.each(initLangCases)(
      "$name passes lang: $expectedLang to runInitWizard",
      async ({ args, expectedLang }) => {
        await runCli(...args);
        expect(runInitWizard).toHaveBeenCalledTimes(1);
        const passedLang = vi.mocked(runInitWizard).mock.calls[0]?.[0]?.lang;
        if (expectedLang === undefined) {
          expect(passedLang).toBeUndefined();
        } else {
          expect(passedLang).toBe(expectedLang);
        }
        expect(exitSpy).not.toHaveBeenCalled();
      },
    );
  });

  describe("embed chapters", () => {
    let chapterFile: string;
    let target: string;
    let stderr: string;
    let stderrSpy: ReturnType<typeof vi.spyOn>;
    let safety: ReturnType<typeof vi.spyOn>;
    let confirmation: ReturnType<typeof vi.spyOn> | undefined;

    beforeEach(() => {
      chapterFile = path.join(tmpDir, "video.chapters.txt");
      target = path.join(tmpDir, "video.embedded.mp4");
      fs.writeFileSync(chapterFile, "0:01 Introduction\n0:31 Finale\n");
      fs.writeFileSync(target, "pre-existing");
      vi.mocked(probeVideoChapters).mockResolvedValue({ durationSeconds: 130.5, chapterCount: 0 });
      safety = vi.spyOn(safetyModule, "ensureWritableTargets");
      stderr = "";
      stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(((
        chunk: string | Uint8Array,
      ) => {
        stderr += chunk.toString();
        return true;
      }) as never);
    });

    afterEach(() => {
      stderrSpy.mockRestore();
      safety.mockRestore();
      confirmation?.mockRestore();
      confirmation = undefined;
    });

    it.each([false, true])(
      "passes chapters to embedding (with subtitle: %s)",
      async (withSubtitle) => {
        if (withSubtitle) {
          chapterFile = path.join(tmpDir, "video.chapters.json");
          fs.writeFileSync(
            chapterFile,
            JSON.stringify([
              { seconds: 31, title: "Finale", timestamp: "ignored" },
              { seconds: 1, title: "Introduction" },
            ]),
          );
        }
        const subtitleArgs = withSubtitle ? [dummySrtPath] : [];
        await runCli(
          "--lang",
          "en",
          "embed",
          dummyVideoPath,
          ...subtitleArgs,
          "--chapters",
          chapterFile,
          "--backup",
        );
        expect(exitSpy).not.toHaveBeenCalled();
        expect(probeVideoChapters).toHaveBeenCalledExactlyOnceWith(dummyVideoPath, "ffmpeg", "en");
        expect(embedSubtitlesToVideo).toHaveBeenCalledExactlyOnceWith(
          dummyVideoPath,
          subtitleArgs.map((sub) => expect.objectContaining({ path: sub })),
          target,
          expect.objectContaining({
            chapters: {
              durationSeconds: 130.5,
              items: [
                { seconds: 1, timestamp: "00:01", title: "Introduction" },
                { seconds: 31, timestamp: "00:31", title: "Finale" },
              ],
            },
          }),
        );
        expect(stripVTControlCharacters(logSpy.mock.calls.flat().join("\n"))).toContain(
          withSubtitle ? "(1 subtitle track(s), 2 chapter(s))" : "(2 chapter(s))",
        );
      },
    );

    it.each([
      {
        withSubtitle: false,
        lang: "ja",
        start: "FFmpeg ストリームコピーでチャプターを埋め込み中...",
        saved: "チャプターを埋め込んだ動画を保存完了: ",
        chapters: /チャプター数.*2 件/,
        subtitles: /字幕行数/,
      },
      {
        withSubtitle: true,
        lang: "en",
        start: "Embedding subtitle track(s) and chapters via FFmpeg stream copy...",
        saved: "Embedded video saved successfully: ",
        chapters: /Chapters.*2 chapter\(s\)/,
        subtitles: /Subtitle Lines.*2 lines/,
      },
    ])(
      "reports embed progress and counts in $lang",
      async ({ withSubtitle, lang, start, saved, chapters, subtitles }) => {
        const spinner = ui.createSpinner("", { isSilent: true });
        const startSpy = vi.spyOn(spinner, "start");
        const succeedSpy = vi.spyOn(spinner, "succeed");
        const create = vi.spyOn(ui, "createSpinner").mockReturnValue(spinner);
        try {
          await runCli(
            "-l",
            lang,
            "embed",
            dummyVideoPath,
            ...(withSubtitle ? [dummySrtPath] : []),
            "--chapters",
            chapterFile,
            "--overwrite",
          );
          expect(exitSpy).not.toHaveBeenCalled();
          expect(startSpy).toHaveBeenCalledWith(start);
          expect(succeedSpy).toHaveBeenCalledWith(saved + path.basename(target));
          const summary = stripVTControlCharacters(logSpy.mock.calls.flat().join("\n"));
          expect(summary).toMatch(chapters);
          if (withSubtitle) expect(summary).toMatch(subtitles);
          else expect(summary).not.toMatch(subtitles);
        } finally {
          create.mockRestore();
        }
      },
    );

    it.each([
      { name: "no inputs", flags: [], message: "Specify at least one subtitle file or --chapters" },
      {
        name: "replacement only",
        flags: ["--replace-chapters"],
        message: "--replace-chapters requires --chapters",
      },
      {
        name: "missing file",
        content: null,
        message: "Chapters file not found: video.chapters.txt",
      },
      { name: "invalid file", content: "bad", message: 'Line 1 of "video.chapters.txt"' },
      {
        name: "beyond duration",
        content: "2:11 Late",
        message: "starts at or after the end of the video",
      },
    ])("skips output safety and backup for $name", async ({ content, flags, message }) => {
      if (content === null) fs.unlinkSync(chapterFile);
      else if (content !== undefined) fs.writeFileSync(chapterFile, content);
      await runCli(
        "--lang",
        "en",
        "embed",
        dummyVideoPath,
        "--backup",
        ...(flags ?? ["--chapters", chapterFile]),
      );
      expect(stripVTControlCharacters(stderr)).toContain(message);
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(safety).not.toHaveBeenCalled();
      expect(embedSubtitlesToVideo).not.toHaveBeenCalled();
      expect(fs.existsSync(`${target}.bak`)).toBe(false);
    });

    it.each([
      { chapterCount: 3, replace: true, answer: undefined, proceeds: true },
      { chapterCount: 3, replace: false, answer: undefined, proceeds: false },
      { chapterCount: 3, replace: false, answer: "y", proceeds: true },
      { chapterCount: 3, replace: false, answer: "n", proceeds: false },
      { chapterCount: 0, replace: false, answer: undefined, proceeds: true },
    ])(
      "handles $chapterCount existing chapters (replace=$replace, answer=$answer)",
      async ({ chapterCount, replace, answer, proceeds }) => {
        vi.mocked(probeVideoChapters).mockResolvedValue({ durationSeconds: 130.5, chapterCount });
        const promptFn = vi.fn().mockResolvedValue(answer);
        const actual = safetyModule.confirmChapterReplacement;
        confirmation = vi
          .spyOn(safetyModule, "confirmChapterReplacement")
          .mockImplementation((video, existing, incoming, options) =>
            actual(video, existing, incoming, {
              ...options,
              isInteractive: answer !== undefined,
              promptFn,
            }),
          );
        const flags = replace ? ["--replace-chapters"] : [];
        await runCli(
          "--lang",
          "en",
          "embed",
          dummyVideoPath,
          "--chapters",
          chapterFile,
          "--backup",
          ...flags,
        );
        expect(promptFn).toHaveBeenCalledTimes(answer === undefined ? 0 : 1);
        expect(safety).toHaveBeenCalledTimes(proceeds ? 1 : 0);
        expect(embedSubtitlesToVideo).toHaveBeenCalledTimes(proceeds ? 1 : 0);
        expect(fs.existsSync(`${target}.bak`)).toBe(proceeds);
        if (!proceeds && answer === undefined) {
          expect(exitSpy).toHaveBeenCalledWith(1);
          expect(stripVTControlCharacters(stderr)).toContain("Specify --replace-chapters");
        } else {
          expect(exitSpy).not.toHaveBeenCalled();
        }
        if (answer === "n") {
          expect(stripVTControlCharacters(logSpy.mock.calls.flat().join("\n"))).toContain(
            "Processing aborted.",
          );
        }
      },
    );

    it("documents optional subtitles and chapter flags", () => {
      const command = createProgram().commands.find((item) => item.name() === "embed");
      const help = stripVTControlCharacters(command?.helpInformation() ?? "").replace(/\s+/g, " ");
      expect(help).toContain("<video-file> [subtitle-files...]");
      expect(help).toContain("Subtitle files to embed as tracks (.srt); optional with --chapters");
      expect(help).toContain("--chapters <file>");
      expect(help).toContain("--replace-chapters");
    });
  });

  describe("embed unsupported container pre-check", () => {
    let stderrOutput = "";
    let stderrSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      stderrOutput = "";
      stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(((
        chunk: string | Uint8Array,
      ) => {
        stderrOutput += chunk.toString();
        return true;
      }) as never);
    });

    afterEach(() => {
      stderrSpy.mockRestore();
    });

    it.each([
      { video: "video.avi", out: undefined, expectedFile: "video.embedded.avi" },
      { video: "video.mp4", out: "out.flv", expectedFile: "out.flv" },
      { video: "video.mp4", out: "out", expectedFile: "out" },
    ])(
      "exits with code 1 and does not embed or back up for $video (out: $out)",
      async ({ video, out, expectedFile }) => {
        const videoPath = path.join(tmpDir, video);
        fs.writeFileSync(videoPath, "");
        const targetPath = path.join(tmpDir, expectedFile);
        fs.writeFileSync(targetPath, "pre-existing");

        const args = ["embed", videoPath, dummySrtPath, "--backup"];
        if (out) {
          args.push("-o", path.join(tmpDir, out));
        }

        await runCli(...args);

        expect(exitSpy).toHaveBeenCalledWith(1);
        expect(embedSubtitlesToVideo).not.toHaveBeenCalled();
        expect(fs.readdirSync(tmpDir).some((f) => f.endsWith(".bak"))).toBe(false);
        expect(stderrOutput).toContain(`Cannot embed subtitle tracks into "${expectedFile}"`);
      },
    );

    it.each([
      {
        name: "English with extension",
        args: ["embed", "video.avi", "dummy.srt"],
        expected:
          'Cannot embed subtitle tracks into "video.embedded.avi": the .avi container does not support soft subtitles (supported: .mp4, .m4v, .mov, .mkv, .webm). Specify an output file with a supported container, for example "-o <name>.mkv".',
      },
      {
        name: "Japanese with extension",
        args: ["--lang", "ja", "embed", "video.avi", "dummy.srt"],
        expected:
          "「video.embedded.avi」には字幕トラックを埋め込めません。.avi のコンテナはソフトサブに対応していません（対応: .mp4, .m4v, .mov, .mkv, .webm）。対応するコンテナの出力先を指定してください（例: -o <名前>.mkv）。",
      },
      {
        name: "English without extension",
        args: ["embed", "video.mp4", "dummy.srt", "-o", "out"],
        expected:
          'Cannot embed subtitle tracks into "out": the (no extension) container does not support soft subtitles (supported: .mp4, .m4v, .mov, .mkv, .webm). Specify an output file with a supported container, for example "-o <name>.mkv".',
      },
      {
        name: "Japanese without extension",
        args: ["--lang", "ja", "embed", "video.mp4", "dummy.srt", "-o", "out"],
        expected:
          "「out」には字幕トラックを埋め込めません。（拡張子なし） のコンテナはソフトサブに対応していません（対応: .mp4, .m4v, .mov, .mkv, .webm）。対応するコンテナの出力先を指定してください（例: -o <名前>.mkv）。",
      },
    ])("formats error message correctly for $name", async ({ args, expected }) => {
      const resolvedArgs = args.map((arg) => {
        if (arg === "video.avi" || arg === "video.mp4") {
          const p = path.join(tmpDir, arg);
          if (!fs.existsSync(p)) fs.writeFileSync(p, "");
          return p;
        }
        if (arg === "dummy.srt") {
          return dummySrtPath;
        }
        if (arg === "out") {
          return path.join(tmpDir, "out");
        }
        return arg;
      });

      await runCli(...resolvedArgs);

      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(embedSubtitlesToVideo).not.toHaveBeenCalled();
      expect(stderrOutput).toContain(expected);
    });

    it("rejects when -o points to input video file and does not create backup", async () => {
      await runCli("embed", dummyVideoPath, dummySrtPath, "-o", dummyVideoPath, "--backup");

      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(embedSubtitlesToVideo).not.toHaveBeenCalled();
      expect(fs.readdirSync(tmpDir).some((f) => f.endsWith(".bak"))).toBe(false);
      expect(stderrOutput).toContain(`Cannot write "${path.basename(dummyVideoPath)}"`);
    });

    it("proceeds to embed when container is supported (-o out.mkv)", async () => {
      const outMkv = path.join(tmpDir, "out.mkv");
      await runCli("embed", dummyVideoPath, dummySrtPath, "-o", outMkv);

      expect(embedSubtitlesToVideo).toHaveBeenCalledWith(
        dummyVideoPath,
        expect.anything(),
        outMkv,
        expect.anything(),
      );
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("displays updated description for root -o option", () => {
      const program = createProgram();
      const outputOption = program.options.find(
        (opt) => opt.attributeName() === "output" || opt.long === "--output",
      );
      expect(outputOption).toBeDefined();
      expect(outputOption?.description).toBe(
        "Output path or base name for the generated subtitle file(s); with --embed or --burn and a video path (e.g. out.mkv), subtitles are saved as out.<lang>.<format>",
      );
    });

    it.each([
      {
        cmd: "root",
        args: ["video.mp4", "--stt-provider", "openrouter", "--stt-model", "m1"],
        getMock: () => processMediaPipeline,
        expected: { sttProvider: "openrouter", sttModel: "m1" },
      },
      {
        cmd: "batch",
        args: ["batch", "./videos", "--stt-provider", "openrouter", "--stt-model", "m1"],
        getMock: () => runBatchPipeline,
        expected: { sttProvider: "openrouter", sttModel: "m1" },
      },
      {
        cmd: "chapters",
        args: ["chapters", "dummy.mp4", "--stt-provider", "openrouter", "--stt-model", "m1"],
        getMock: () => processChaptersPipeline,
        expected: { sttProvider: "openrouter", sttModel: "m1" },
      },
      {
        cmd: "summarize",
        args: ["summarize", "dummy.mp4", "--stt-provider", "openrouter", "--stt-model", "m1"],
        getMock: () => processSummaryPipeline,
        expected: { sttProvider: "openrouter", sttModel: "m1" },
      },
    ])(
      "passes --stt-provider and --stt-model to $cmd pipeline",
      async ({ args, getMock, expected }) => {
        const resolvedArgs = args.map((a) => (a === "dummy.mp4" ? dummyVideoPath : a));
        await runCli(...resolvedArgs);
        expect(getMock()).toHaveBeenCalledWith(expect.objectContaining(expected));
      },
    );

    it.each([
      {
        cmd: "root",
        args: [
          "video.mp4",
          "--llm-provider",
          "openrouter",
          "--llm-model",
          "google/gemini-3.8-flash",
        ],
        getMock: () => processMediaPipeline,
        expected: { llmProvider: "openrouter", llmModel: "google/gemini-3.8-flash" },
      },
      {
        cmd: "batch",
        args: [
          "batch",
          "./videos",
          "--llm-provider",
          "openrouter",
          "--llm-model",
          "google/gemini-3.8-flash",
        ],
        getMock: () => runBatchPipeline,
        expected: { llmProvider: "openrouter", llmModel: "google/gemini-3.8-flash" },
      },
      {
        cmd: "chapters",
        args: [
          "chapters",
          "dummy.mp4",
          "--llm-provider",
          "openrouter",
          "--llm-model",
          "google/gemini-3.8-flash",
        ],
        getMock: () => processChaptersPipeline,
        expected: { llmProvider: "openrouter", llmModel: "google/gemini-3.8-flash" },
      },
      {
        cmd: "summarize",
        args: [
          "summarize",
          "dummy.mp4",
          "--llm-provider",
          "openrouter",
          "--llm-model",
          "google/gemini-3.8-flash",
        ],
        getMock: () => processSummaryPipeline,
        expected: { llmProvider: "openrouter", llmModel: "google/gemini-3.8-flash" },
      },
    ])(
      "passes --llm-provider and --llm-model to $cmd pipeline",
      async ({ args, getMock, expected }) => {
        const resolvedArgs = args.map((a) => (a === "dummy.mp4" ? dummyVideoPath : a));
        await runCli(...resolvedArgs, "--llm-reasoning-effort", "medium");
        expect(getMock()).toHaveBeenCalledWith(
          expect.objectContaining({ ...expected, llmReasoningEffort: "medium" }),
        );
      },
    );

    it("passes --llm-provider and --llm-model to translate command", async () => {
      await runCli(
        "translate",
        dummySrtPath,
        "-t",
        "ja",
        "--llm-provider",
        "openrouter",
        "--llm-model",
        "google/gemini-3.8-flash",
      );
      expect(translateSrtEntries).toHaveBeenCalled();
      const model = vi.mocked(translateSrtEntries).mock.calls[0]?.[2];
      expect(model?.logLabel).toBe("OpenRouter API");
      expect(model?.model).toBe("google/gemini-3.8-flash");
    });
  });

  describe("config set and show STT provider options", () => {
    it("saves openrouterApiKey, sttProvider, and openrouterSttModel when provided", async () => {
      await runCli(
        "config",
        "set",
        "--openrouter-key",
        "sk-or-v1-dummykey12345678",
        "--stt-provider",
        "OpenRouter",
        "--openrouter-stt-model",
        "custom/scribe-model",
      );

      expect(saveGlobalConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          openrouterApiKey: "sk-or-v1-dummykey12345678",
          sttProvider: "openrouter",
          openrouterSttModel: "custom/scribe-model",
        }),
        expect.anything(),
      );
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("exits with code 1 and does not save config when stt-provider is invalid", async () => {
      let stderrOutput = "";
      const errorSpy = vi.spyOn(console, "error").mockImplementation((msg: unknown) => {
        stderrOutput += String(msg);
      });

      await runCli("config", "set", "--stt-provider", "foo");

      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(saveGlobalConfig).not.toHaveBeenCalled();
      expect(stderrOutput).toContain("foo");
      errorSpy.mockRestore();
    });

    describe("config show", () => {
      afterEach(() => {
        vi.mocked(getConfig).mockReturnValue(mockConfig);
      });

      it.each([false, true])(
        "aligns every config row with optional settings present: %s",
        async (withOptional) => {
          vi.mocked(getConfig).mockReturnValue({
            ...mockConfig,
            ...(withOptional
              ? {
                  whisperPrompt: "test hint",
                  prompt: "test prompt",
                  glossary: "test=example",
                  geminiModel: "test-gemini",
                  groqModel: "test-groq",
                  openrouterSttModel: "test/stt",
                  openrouterLlmModel: "test/llm",
                  concurrency: 3,
                  maxLength: 42,
                  burnPosition: "top",
                  burnFontSize: 24,
                }
              : {}),
          });
          await runCli("config", "show");
          const rows: string[] = logSpy.mock.calls
            .map(([text]: unknown[]) => stripVTControlCharacters(String(text)))
            .filter((line: string) => line.includes(":") && !line.includes("Config File:"));
          expect(rows.length).toBe(withOptional ? 24 : 13);
          expect(rows.map((line) => ui.displayWidth(line.slice(0, line.indexOf(":"))))).toEqual(
            rows.map(
              () => (withOptional ? "OpenRouter STT Model" : "OpenRouter API Key").length + 1,
            ),
          );
        },
      );

      it.each([
        { lang: "en", withModel: true },
        { lang: "en", withModel: false },
        { lang: "ja", withModel: true },
        { lang: "ja", withModel: false },
      ] as const)(
        "displays concurrency in order ($lang, model: $withModel)",
        async ({ lang, withModel }) => {
          vi.mocked(getConfig).mockReturnValue({
            ...mockConfig,
            lang,
            concurrency: 3,
            groqModel: "test-groq",
            ...(withModel ? { openrouterLlmModel: "test/llm" } : {}),
            maxLength: 42,
          });
          await runCli("config", "show");
          const lines = stripVTControlCharacters(logSpy.mock.calls.flat().join("\n")).split("\n");
          const labels = getI18n(lang).config.showLabels;
          const index = lines.findIndex((line) =>
            line.startsWith(lang === "en" ? "Concurrency " : "並行数 "),
          );
          expect(index).toBeGreaterThanOrEqual(0);
          expect(lines[index]?.split(" : ")[1]).toBe("3");
          expect(lines[index - 1]).toContain(
            withModel ? labels.openrouterLlmModel : labels.groqModel,
          );
          for (const label of [labels.maxLength, labels.updateCheck]) {
            expect(lines.findIndex((line) => line.startsWith(label))).toBeGreaterThan(index);
          }
        },
      );

      it.each(["en", "ja"] as const)("omits unset concurrency in %s", async (lang) => {
        vi.mocked(getConfig).mockReturnValue({ ...mockConfig, lang, concurrency: undefined });
        await runCli("config", "show");
        const printed = stripVTControlCharacters(logSpy.mock.calls.flat().join("\n"));
        expect(printed).not.toMatch(/Concurrency|並行数/);
      });

      it("displays Groq auto transcription when only Groq API key is configured", async () => {
        vi.mocked(getConfig).mockReturnValue({
          ...mockConfig,
          groqApiKey: "gsk_testgroqkey12345678",
          openrouterApiKey: undefined,
        });

        await runCli("config", "show");

        const logged = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
        expect(logged).toContain("Transcription      : Groq (whisper-large-v3-turbo) [auto]");
        expect(logged).toContain("OpenRouter API Key : (Not configured)");
        expect(logged).not.toContain("gsk_testgroqkey12345678");
      });

      it("displays OpenRouter auto transcription and masked key when OpenRouter API key is configured", async () => {
        vi.mocked(getConfig).mockReturnValue({
          ...mockConfig,
          groqApiKey: "",
          openrouterApiKey: "sk-or-v1-openroutersecret1234",
          openrouterSttModel: "elevenlabs/scribe-v2",
        });

        await runCli("config", "show");

        const logged = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
        expect(logged).toContain("Transcription        : OpenRouter (elevenlabs/scribe-v2) [auto]");
        expect(logged).toContain("OpenRouter API Key   : sk-o...1234");
        expect(logged).toContain("OpenRouter STT Model : elevenlabs/scribe-v2");
        expect(logged).not.toContain("sk-or-v1-openroutersecret1234");
      });

      it.each([
        [undefined, "microsoft/mai-transcribe-2.5"],
        [true, "elevenlabs/scribe-v3"],
      ] as const)("displays the OpenRouter default when diarize is %s", async (diarize, model) => {
        vi.mocked(getConfig).mockReturnValue({
          ...mockConfig,
          openrouterApiKey: "test-key",
          openrouterSttModel: undefined,
          diarize,
        });

        await runCli("config", "show");

        const logged = stripVTControlCharacters(logSpy.mock.calls.flat().join("\n"));
        expect(logged.split("\n").map((line) => line.replace(/\s+/g, " "))).toContain(
          `Transcription : OpenRouter (${model}) [auto]`,
        );
      });

      it("displays invalid provider message without throwing when sttProvider is invalid", async () => {
        vi.mocked(getConfig).mockReturnValue({
          ...mockConfig,
          sttProvider: "bar",
        });

        await runCli("config", "show");

        const logged = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
        expect(logged).toContain('Transcription      : invalid provider "bar"');
        expect(exitSpy).not.toHaveBeenCalled();
      });
    });
  });

  describe("config saved settings", () => {
    const originalEnv = process.env;
    let configPath: string;
    let errorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(async () => {
      process.env = { ...originalEnv };
      isolateConfigAndEnv(tmpDir);
      const actual = await vi.importActual<typeof import("./config.js")>("./config.js");
      configPath = actual.getGlobalConfigPath();
      vi.mocked(getConfig).mockImplementation(actual.getConfig);
      vi.mocked(saveGlobalConfig).mockImplementation(actual.saveGlobalConfig);
      errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
      process.env = originalEnv;
      vi.mocked(getConfig).mockReset().mockReturnValue(mockConfig);
      vi.mocked(saveGlobalConfig).mockReset();
      errorSpy.mockRestore();
    });

    function placeConfig(config: object): void {
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      fs.writeFileSync(configPath, JSON.stringify(config), "utf8");
    }

    it.each(["true", "false"])("saves scene notes default %s", async (value) => {
      placeConfig({});
      await runCli("config", "set", "--auto-context", value);
      expect(JSON.parse(fs.readFileSync(configPath, "utf8"))).toEqual({
        autoContext: value === "true",
      });
    });
    it.each(["en", "ja"] as const)("validates and displays scene notes in %s", async (lang) => {
      placeConfig({ lang, autoContext: true });
      await runCli("config", "set", "--auto-context", "yes", "--prompt", "Changed");
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(stripVTControlCharacters(errorSpy.mock.calls.flat().join("\n"))).toContain(
        getI18n(lang).config.invalidAutoContext("yes"),
      );
      expect(JSON.parse(fs.readFileSync(configPath, "utf8"))).toEqual({ lang, autoContext: true });
      await runCli("config", "show");
      expect(stripVTControlCharacters(logSpy.mock.calls.flat().join("\n"))).toContain(
        getI18n(lang).config.showLabels.autoContext,
      );
    });

    it.each(["true", "false"])("saves keyterms default %s without other options", async (value) => {
      placeConfig({ prompt: "test prompt" });
      await runCli("config", "set", "--keyterms", value);
      expect(JSON.parse(fs.readFileSync(configPath, "utf8"))).toEqual({
        prompt: "test prompt",
        keyterms: value === "true",
      });
      expect(exitSpy).not.toHaveBeenCalled();
    });

    describe.each(["en", "ja"] as const)("%s keyterms settings", (lang) => {
      it("rejects invalid values without saving", async () => {
        placeConfig({ lang, keyterms: true });
        const before = fs.readFileSync(configPath, "utf8");
        await runCli("config", "set", "--keyterms", "maybe", "--prompt", "Changed");
        expect(exitSpy).toHaveBeenCalledWith(1);
        expect(stripVTControlCharacters(errorSpy.mock.calls.flat().join("\n"))).toContain(
          lang === "en"
            ? 'Invalid value for --keyterms: "maybe". Use true or false.'
            : '--keyterms の値が正しくありません: "maybe"。true か false を指定してください。',
        );
        expect(fs.readFileSync(configPath, "utf8")).toBe(before);
        expect(saveGlobalConfig).not.toHaveBeenCalled();
      });

      it.each([undefined, true, false])(
        "shows keyterms setting %s directly below speaker labels",
        async (keyterms) => {
          placeConfig({ lang, ...(keyterms !== undefined ? { keyterms } : {}) });
          await runCli("config", "show");
          const rows = stripVTControlCharacters(logSpy.mock.calls.flat().join("\n")).split("\n");
          const m = getI18n(lang).config;
          const index = rows.findIndex((line) => line.includes(m.showLabels.diarize));
          const expectedValue =
            keyterms === true
              ? m.enabled
              : keyterms === false
                ? m.disabled
                : lang === "en"
                  ? "Default (microsoft/mai-transcribe-2.5 only)"
                  : "既定（microsoft/mai-transcribe-2.5 にだけ送る）";
          expect(rows[index + 1]?.split(" : ").map((part) => part.trim())).toEqual([
            lang === "en" ? "Glossary Keyterms" : "用語集の keyterms",
            expectedValue,
          ]);
        },
      );
    });

    it.each(["true", "false"])("saves speaker default %s without other options", async (value) => {
      placeConfig({ prompt: "test prompt" });
      await runCli("config", "set", "--diarize", value);
      expect(JSON.parse(fs.readFileSync(configPath, "utf8"))).toEqual({
        prompt: "test prompt",
        diarize: value === "true",
      });
      expect(exitSpy).not.toHaveBeenCalled();
    });

    describe.each(["en", "ja"] as const)("%s speaker settings", (lang) => {
      it("rejects invalid values without saving", async () => {
        placeConfig({ lang, diarize: true });
        const before = fs.readFileSync(configPath, "utf8");
        await runCli("config", "set", "--diarize", "yes", "--prompt", "Changed");
        expect(exitSpy).toHaveBeenCalledWith(1);
        expect(stripVTControlCharacters(errorSpy.mock.calls.flat().join("\n"))).toContain(
          getI18n(lang).config.invalidDiarize("yes"),
        );
        expect(fs.readFileSync(configPath, "utf8")).toBe(before);
        expect(saveGlobalConfig).not.toHaveBeenCalled();
      });
      it.each([true, false])("shows speaker default %s next to refinement", async (diarize) => {
        placeConfig({ lang, diarize });
        await runCli("config", "show");
        const rows = stripVTControlCharacters(logSpy.mock.calls.flat().join("\n")).split("\n");
        const m = getI18n(lang).config;
        const index = rows.findIndex((line) => line.includes(m.showLabels.refine));
        expect(rows[index + 1]?.split(" : ").map((part) => part.trim())).toEqual([
          m.showLabels.diarize,
          diarize ? m.enabled : m.disabled,
        ]);
      });
    });

    it.each([
      { input: "TRUE", expected: true },
      { input: " 1 ", expected: true },
      { input: "0", expected: false },
      { input: "false", expected: false },
    ])("saves refinement $input as a boolean", async ({ input, expected }) => {
      placeConfig({ prompt: "test prompt" });
      await runCli("config", "set", "--refine", input);
      expect(JSON.parse(fs.readFileSync(configPath, "utf8"))).toEqual({
        prompt: "test prompt",
        refine: expected,
      });
      const output = stripVTControlCharacters(logSpy.mock.calls.flat().join("\n"));
      expect(output).toContain(getI18n("en").config.setSaved(""));
      expect(output).not.toContain(getI18n("en").config.setNothing);
      expect(exitSpy).not.toHaveBeenCalled();
    });

    describe.each(["en", "ja"] as const)("%s refinement", (lang) => {
      it.each(["yes", ""])("rejects refinement %j without saving other options", async (input) => {
        placeConfig({ refine: true, prompt: "test prompt" });
        const before = fs.readFileSync(configPath, "utf8");
        await runCli("config", "set", "--refine", input, "--prompt", "new prompt", "-l", lang);
        expect(exitSpy).toHaveBeenCalledWith(1);
        const message =
          lang === "en"
            ? `Invalid value for --refine: "${input}". Use true or false.`
            : `--refine の値が正しくありません: "${input}"。true か false を指定してください。`;
        expect(stripVTControlCharacters(errorSpy.mock.calls.flat().join("\n"))).toBe(
          `\n✖ ${message}\n`,
        );
        expect(saveGlobalConfig).not.toHaveBeenCalled();
        expect(fs.readFileSync(configPath, "utf8")).toBe(before);
      });

      it.each([
        { saved: undefined, env: undefined, enabled: false },
        { saved: true, env: undefined, enabled: true },
        { saved: true, env: "false", enabled: false },
      ])(
        "shows refinement after text generation ($saved, $env)",
        async ({ saved, env, enabled }) => {
          placeConfig({ lang, refine: saved });
          if (env !== undefined) process.env["VSUB_REFINE"] = env;
          await runCli("config", "show");
          const rows = stripVTControlCharacters(logSpy.mock.calls.flat().join("\n"))
            .split("\n")
            .filter((line) => line.includes(" : "));
          const generationLabel = lang === "en" ? "Text Generation" : "テキスト生成";
          const index = rows.findIndex((line) => line.split(" : ")[0]?.trim() === generationLabel);
          expect(index).toBeGreaterThanOrEqual(0);
          const refineRow = rows[index + 1]?.split(" : ");
          expect(refineRow?.[0]?.trim()).toBe(
            lang === "en" ? "Refine Transcript" : "文字起こしの修正",
          );
          const m = getI18n(lang).config;
          expect(refineRow?.[1]).toBe(enabled ? m.enabled : m.disabled);
          expect(new Set(rows.map((row) => ui.displayWidth(row.split(" : ")[0] ?? ""))).size).toBe(
            1,
          );
        },
      );
    });

    it("saves normalized target languages alone without showing empty-setting guidance", async () => {
      placeConfig({ prompt: "test prompt" });
      await runCli("config", "set", "--target-lang", "EN, ja ,en");
      expect(JSON.parse(fs.readFileSync(configPath, "utf8"))).toEqual({
        prompt: "test prompt",
        targetLang: "en,ja",
      });
      const output = logSpy.mock.calls.flat().join("\n");
      expect(output).toContain(getI18n("en").config.setSaved(""));
      expect(output).not.toContain(getI18n("en").config.setNothing);
      expect(exitSpy).not.toHaveBeenCalled();
    });

    describe.each(["en", "ja"] as const)("%s validation", (lang) => {
      it.each(["japanese", "ja;en", "", "  ", " , "])(
        "rejects %j without saving any options",
        async (input) => {
          placeConfig({ targetLang: "fr", prompt: "test prompt" });
          const before = fs.readFileSync(configPath, "utf8");
          await runCli(
            "config",
            "set",
            "-l",
            lang,
            "--target-lang",
            input,
            "--prompt",
            "new prompt",
          );
          expect(exitSpy).toHaveBeenCalledWith(1);
          expect(errorSpy.mock.calls.flat().join("\n")).toContain(
            getI18n(lang).pipeline.invalidTargetLang(input),
          );
          expect(saveGlobalConfig).not.toHaveBeenCalled();
          expect(fs.readFileSync(configPath, "utf8")).toBe(before);
        },
      );
    });

    describe.each(["en", "ja"] as const)("%s display", (lang) => {
      it.each([
        { saved: undefined, env: undefined, expected: "ja" },
        { saved: "EN, ja ,en", env: undefined, expected: "EN, ja ,en" },
        { saved: "fr", env: "ZH-TW, en", expected: "ZH-TW, en" },
      ])(
        "shows $expected below display language with aligned colons",
        async ({ saved, env, expected }) => {
          placeConfig({ lang, targetLang: saved });
          if (env !== undefined) process.env["VSUB_TARGET_LANG"] = env;
          await runCli("config", "show");
          const labels = getI18n(lang).config.showLabels;
          const rows = logSpy.mock.calls
            .map(([text]: unknown[]) => String(text))
            .filter((line: string) => line.includes(" : "));
          expect(rows[0]?.split(" : ")[0]?.trim()).toBe(labels.lang);
          expect(rows[1]?.split(" : ")[0]?.trim()).toBe(
            lang === "en" ? "Target Language" : "翻訳先",
          );
          expect(rows[1]?.split(" : ")[1]).toBe(expected);
          expect(
            new Set(rows.map((row: string) => ui.displayWidth(row.split(" : ")[0] ?? ""))).size,
          ).toBe(1);
        },
      );
    });
  });

  describe("config set and show LLM provider options", () => {
    it.each([
      {
        name: "--llm-provider only",
        args: ["--llm-provider", "OpenRouter"],
        expectedSaved: { llmProvider: "openrouter" },
        unexpectedKeys: ["openrouterLlmModel"],
      },
      {
        name: "--openrouter-llm-model only",
        args: ["--openrouter-llm-model", "custom/llm-model"],
        expectedSaved: { openrouterLlmModel: "custom/llm-model" },
        unexpectedKeys: ["llmProvider"],
      },
      {
        name: "both --llm-provider and --openrouter-llm-model",
        args: ["--llm-provider", "OpenRouter", "--openrouter-llm-model", "custom/llm-model"],
        expectedSaved: {
          llmProvider: "openrouter",
          openrouterLlmModel: "custom/llm-model",
        },
        unexpectedKeys: [],
      },
    ])("saves settings when $name is provided", async ({ args, expectedSaved, unexpectedKeys }) => {
      await runCli("config", "set", ...args);

      expect(saveGlobalConfig).toHaveBeenCalledWith(
        expect.objectContaining(expectedSaved),
        expect.anything(),
      );
      const saved = vi.mocked(saveGlobalConfig).mock.calls[0]?.[0] as Record<string, unknown>;
      for (const key of unexpectedKeys) {
        expect(saved[key]).toBeUndefined();
      }
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("exits with code 1 and does not save config when llm-provider is invalid", async () => {
      let stderrOutput = "";
      const errorSpy = vi.spyOn(console, "error").mockImplementation((msg: unknown) => {
        stderrOutput += String(msg);
      });

      await runCli("config", "set", "--llm-provider", "foo");

      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(saveGlobalConfig).not.toHaveBeenCalled();
      expect(stderrOutput).toContain("foo");
      errorSpy.mockRestore();
    });

    describe("config show", () => {
      afterEach(() => {
        vi.mocked(getConfig).mockReturnValue(mockConfig);
      });

      it("displays Gemini auto text generation when Gemini API key is configured", async () => {
        vi.mocked(getConfig).mockReturnValue({
          ...mockConfig,
          geminiApiKey: "test-gemini-key",
          llmProvider: undefined,
        });

        await runCli("config", "show");

        const logged = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
        expect(logged).toContain("Text Generation    : Gemini (gemini-3.8-flash) [auto]");
      });

      it("displays OpenRouter auto text generation when Gemini API key is missing", async () => {
        vi.mocked(getConfig).mockReturnValue({
          ...mockConfig,
          geminiApiKey: "",
          llmProvider: undefined,
        });

        await runCli("config", "show");

        const logged = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
        expect(logged).toContain(
          "Text Generation    : OpenRouter (google/gemini-3.8-flash) [auto]",
        );
      });

      it("displays OpenRouter setting and OpenRouter LLM Model when configured", async () => {
        const originalEnv = process.env;
        process.env = {
          ...originalEnv,
          VSUB_LLM_PROVIDER: "openrouter",
          VSUB_OPENROUTER_LLM_MODEL: "custom/llm-model",
        };
        try {
          vi.mocked(getConfig).mockReturnValue({
            ...mockConfig,
            llmProvider: "openrouter",
            openrouterLlmModel: "custom/llm-model",
          });

          await runCli("config", "show");

          const logged = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
          expect(logged).toContain(
            "Text Generation      : OpenRouter (custom/llm-model) [setting]",
          );
          expect(logged).toContain("OpenRouter LLM Model : custom/llm-model");
        } finally {
          process.env = originalEnv;
        }
      });

      it("displays invalid provider message without throwing when llmProvider is invalid", async () => {
        vi.mocked(getConfig).mockReturnValue({
          ...mockConfig,
          llmProvider: "bar" as unknown as "gemini",
        });

        await runCli("config", "show");

        const logged = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
        expect(logged).toContain('Text Generation    : invalid provider "bar"');
        expect(exitSpy).not.toHaveBeenCalled();
      });
    });
  });

  describe("command help descriptions", () => {
    const prohibitedPhrases = [
      "via Gemini API",
      "for Gemini translation",
      "to Gemini API",
      "Force Gemini translation",
    ];

    it.each([
      {
        name: "main program",
        getHelp: () => createProgram().helpInformation(),
        expectedPhrases: [
          "CLI tool to extract audio from video/audio files, transcribe speech via OpenRouter (MAI-Transcribe 2.5, default) or Groq Whisper, and generate multilingual subtitles (.srt, .vtt, .txt, .json) via Gemini directly or through OpenRouter.",
          "Additional instruction prompt for translation",
          "Number of concurrent translation requests",
          "Gemini model to use for translation (Gemini provider only)",
          "Correct speech recognition errors in the transcript with the text generation model before translation (default: VSUB_REFINE, config, or off; uses --glossary, --prompt, and --context; timing and line count are kept)",
          "--no-refine Do not refine the transcript, even if VSUB_REFINE or the config turns it on",
          "Force translation even if detected language matches target language",
        ],
      },
      {
        name: "batch subcommand",
        getHelp: () => {
          const prog = createProgram();
          return prog.commands.find((c) => c.name() === "batch")?.helpInformation() ?? "";
        },
        expectedPhrases: [
          "Additional instruction prompt for translation",
          "Number of concurrent translation requests",
          "Gemini model to use for translation (Gemini provider only)",
          "Correct speech recognition errors in the transcript with the text generation model before translation (default: VSUB_REFINE, config, or off; uses --glossary, --prompt, and --context; timing and line count are kept)",
          "--no-refine Do not refine the transcript, even if VSUB_REFINE or the config turns it on",
          "Force translation even if detected language matches target language",
        ],
      },
      {
        name: "chapters subcommand",
        getHelp: () => {
          const prog = createProgram();
          return prog.commands.find((c) => c.name() === "chapters")?.helpInformation() ?? "";
        },
        expectedPhrases: [
          "Generate video chapters (table of contents) from media or subtitle files via Gemini or OpenRouter",
          "Additional instruction prompt for chapter generation",
          "Target language for chapter titles; only the first is used if several are given (default: config or ja)",
          "Gemini model to use for chapters generation (Gemini provider only)",
        ],
      },
      {
        name: "summarize subcommand",
        getHelp: () => {
          const prog = createProgram();
          return prog.commands.find((c) => c.name() === "summarize")?.helpInformation() ?? "";
        },
        expectedPhrases: [
          "Generate structured summary and key topic highlights from media or subtitle files via Gemini or OpenRouter",
          "Additional instruction prompt for summary generation",
          "Target language for summary; only the first is used if several are given (default: config or ja)",
          "Gemini model to use for summary generation (Gemini provider only)",
        ],
      },
      {
        name: "translate subcommand",
        getHelp: () => {
          const prog = createProgram();
          return prog.commands.find((c) => c.name() === "translate")?.helpInformation() ?? "";
        },
        expectedPhrases: [
          "Directly translate an existing subtitle file (.srt) into target language(s) via Gemini or OpenRouter",
          "Additional instruction prompt for translation",
          "Number of concurrent translation requests",
          "Gemini model to use for translation (Gemini provider only)",
        ],
      },
      {
        name: "config set subcommand",
        getHelp: () => {
          const prog = createProgram();
          const configCmd = prog.commands.find((c) => c.name() === "config");
          return configCmd?.commands.find((c) => c.name() === "set")?.helpInformation() ?? "";
        },
        expectedPhrases: [
          "transcript refinement, speaker labels, glossary keyterms, scene notes, or FFmpeg path",
          "--keyterms <boolean> Glossary keyterms on OpenRouter in the main command, batch, chapters, and summarize: true also sends them to elevenlabs/scribe models (costs extra), false sends them to no model (when unset: microsoft/mai-transcribe-2.5 only) (true/false)",
          "--refine <boolean> Refine the transcript with the text generation model by default in the main command, batch, translate, chapters, and summarize (true/false)",
          "Default translation instruction prompt",
          "Default concurrent translation requests (e.g. 3)",
          "OpenRouter API Key (for transcription and text generation)",
          "Default text generation provider: gemini, openrouter, or openai-compatible",
          "Default OpenRouter text generation model (e.g. google/gemini-3.8-flash)",
          "--llm-reasoning-effort <level> Default reasoning effort for text generation with OpenRouter and Gemini: minimal, low, medium, or high (default: low)",
          "--openai-compatible-llm-reasoning-effort <effort> Reasoning effort sent as reasoning_effort to the OpenAI-compatible text generation API (e.g. low; passed through as-is, not sent unless set)",
        ],
      },
      {
        name: "init subcommand",
        getHelp: () => {
          const prog = createProgram();
          return prog.commands.find((c) => c.name() === "init")?.helpInformation() ?? "";
        },
        expectedPhrases: [
          "Interactive setup wizard to choose the transcription and text generation providers and verify API keys, FFmpeg, and preferences",
        ],
      },
    ])("verifies help text for $name", ({ getHelp, expectedPhrases }) => {
      const help = getHelp();
      const normalizedHelp = help.replace(/\s+/g, " ");
      for (const phrase of expectedPhrases) {
        expect(normalizedHelp).toContain(phrase.replace(/\s+/g, " "));
      }
      for (const prohibited of prohibitedPhrases) {
        expect(help).not.toContain(prohibited);
      }
    });
  });
});
