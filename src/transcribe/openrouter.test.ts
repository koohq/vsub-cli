import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOpenRouterTranscriber,
  DEFAULT_OPENROUTER_DIARIZE_STT_MODEL,
  DEFAULT_OPENROUTER_STT_MODEL,
  getOpenRouterKeytermsSupport,
  OPENROUTER_LIMITS,
  OPENROUTER_STT_PROFILE,
  supportsOpenRouterDiarize,
} from "./openrouter.js";
import { createTranscriber } from "./select.js";
import { transcribeAudioSegments } from "./transcriber.js";
import { buildEntriesFromWords } from "./words.js";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

it.each([
  ["elevenlabs/scribe-v3", true],
  ["elevenlabs/scribe-v2", true],
  [" ElevenLabs/Scribe-v2 ", true],
  ["elevenlabs/scribe-v2-medical", true],
  ["microsoft/mai-transcribe-2.5", true],
  [" Microsoft/MAI-Transcribe-2.5 ", true],
  ["microsoft/mai-transcribe-2", false],
  ["microsoft/mai-transcribe-2.5-preview", false],
  ["microsoft/mai-transcribe-2.50", false],
  ["openai/whisper-1", false],
  ["", false],
] as const)("supports diarization for OpenRouter model %j: %s", (model, supported) => {
  expect(supportsOpenRouterDiarize(model)).toBe(supported);
});

it.each([
  ["microsoft/mai-transcribe-2.5", "included"],
  [" Microsoft/MAI-Transcribe-2.5 ", "included"],
  ["elevenlabs/scribe-v2", "extra-cost"],
  ["elevenlabs/scribe-v3", "extra-cost"],
  [" ElevenLabs/Scribe-v3 ", "extra-cost"],
  ["elevenlabs/scribe-v2-medical", "extra-cost"],
  ["elevenlabs/scribe-v2-2026-01-01", "extra-cost"],
  ["microsoft/mai-transcribe-2", undefined],
  ["microsoft/mai-transcribe-2.5-preview", undefined],
  ["microsoft/mai-transcribe-2.50", undefined],
  ["openai/whisper-1", undefined],
  ["", undefined],
] as const)("classifies keyterms support for OpenRouter model %j: %s", (model, support) => {
  expect(getOpenRouterKeytermsSupport(model)).toBe(support);
});

describe("openrouter.ts", () => {
  it("sends repeated keyterms[] parts with diarize to every chunk and logs once", async () => {
    const fetch = vi.fn().mockImplementation(async () => jsonResponse(200, { segments: [] }));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const transcriber = createOpenRouterTranscriber("test-key", { fetch });
    await transcribeAudioSegments([audioPathA, audioPathB], transcriber, true, undefined, {
      diarize: true,
      keyterms: ["Antigravity", "vsub"],
    });
    for (const [, init] of fetch.mock.calls) {
      const form = init.body as FormData;
      expect(form.getAll("keyterms[]")).toEqual(["Antigravity", "vsub"]);
      expect(form.get("diarize")).toBe("true");
      expect(form.has("prompt")).toBe(false);
    }
    expect(
      error.mock.calls.filter(([line]) =>
        String(line).includes("[OpenRouter API] Sending 2 keyterms."),
      ),
    ).toHaveLength(1);
    fetch.mockClear();
    error.mockClear();
    for (const keyterms of [[], undefined]) {
      await transcriber.transcribe(audioPathA, { keyterms, verbose: true });
      const call = fetch.mock.calls.at(-1);
      expect(call).toBeDefined();
      const form = (call as [string, RequestInit])[1].body as FormData;
      expect(form.has("keyterms[]")).toBe(false);
    }
    expect(error.mock.calls.filter(([line]) => String(line).includes("keyterms"))).toHaveLength(0);
  });

  it.each([false, true])("requests and reads speakers only when enabled (%s)", async (diarize) => {
    const raw = [
      { speaker_label: " custom ", speaker: 3 },
      { speaker: 0 },
      { speaker: " label " },
      {},
      { speaker: 1.5 },
      { speaker_label: " ", speaker: 2 },
    ];
    const fetch = vi.fn().mockImplementation(async () =>
      jsonResponse(200, {
        words: raw.map((speaker, i) => ({ word: "Hello", start: i, end: i + 0.5, ...speaker })),
      }),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const transcriber = createOpenRouterTranscriber("test-key", { fetch });
    const result = await transcribeAudioSegments(
      [audioPathA, audioPathB],
      transcriber,
      true,
      undefined,
      { diarize },
    );
    for (const [, init] of fetch.mock.calls)
      expect((init.body as FormData).get("diarize")).toBe(diarize ? "true" : null);
    expect(result.wordChunks?.[0]?.words.map((word) => word.speaker)).toEqual(
      diarize
        ? ["custom", "speaker_0", "label", undefined, undefined, "speaker_2"]
        : raw.map(() => undefined),
    );
    expect(
      error.mock.calls.filter(([line]) =>
        String(line).includes("Requesting speaker labels (diarize)."),
      ),
    ).toHaveLength(diarize ? 1 : 0);
  });
  let tempDir: string;
  let audioPathA: string;
  let audioPathB: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vsub-openrouter-test-"));
    audioPathA = path.join(tempDir, "chunk_001.m4a");
    audioPathB = path.join(tempDir, "chunk_002.m4a");
    fs.writeFileSync(audioPathA, "dummy-a");
    fs.writeFileSync(audioPathB, "dummy-b");
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  describe("profile and limits constants", () => {
    it("should have expected OPENROUTER_LIMITS", () => {
      expect(OPENROUTER_LIMITS).toEqual({
        maxFileBytes: 24_000_000,
        segmentSeconds: 300,
        maxChunkSeconds: 300,
      });
    });

    it("should have expected OPENROUTER_STT_PROFILE", () => {
      expect(DEFAULT_OPENROUTER_STT_MODEL).toBe("microsoft/mai-transcribe-2.5");
      expect(DEFAULT_OPENROUTER_DIARIZE_STT_MODEL).toBe("elevenlabs/scribe-v3");
      expect(OPENROUTER_STT_PROFILE).toEqual({
        logLabel: "OpenRouter API",
        baseUrl: "https://openrouter.ai/api/v1",
        defaultModel: "microsoft/mai-transcribe-2.5",
        limits: OPENROUTER_LIMITS,
        promptField: "none",
        keytermsField: "keyterms[]",
        maxConcurrentRequests: 1,
        requestTimeoutMs: 120_000,
      });
    });
  });

  describe("createOpenRouterTranscriber", () => {
    it("should create transcriber with OpenRouter profile and target correct endpoint", async () => {
      const mockFetch = vi.fn().mockResolvedValueOnce(
        jsonResponse(200, {
          segments: [],
          language: "jpn",
        }),
      );

      const transcriber = createOpenRouterTranscriber("test-openrouter-key", {
        fetch: mockFetch,
      });

      expect(transcriber.logLabel).toBe("OpenRouter API");
      expect(transcriber.limits).toEqual(OPENROUTER_LIMITS);

      await transcriber.transcribe(audioPathA);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://openrouter.ai/api/v1/audio/transcriptions");
      const headers = new Headers(init.headers);
      expect(headers.get("Authorization")).toBe("Bearer test-openrouter-key");
    });
  });

  describe("createTranscriber selector", () => {
    it("should default to Groq transcriber when provider is omitted", () => {
      const transcriber = createTranscriber({ groqApiKey: "gsk_test" });
      expect(transcriber.logLabel).toBe("Groq API");
    });

    it("should return Groq transcriber when provider is 'groq'", () => {
      const transcriber = createTranscriber({ groqApiKey: "gsk_test" }, "groq");
      expect(transcriber.logLabel).toBe("Groq API");
    });

    it("should return OpenRouter transcriber when provider is 'openrouter' and key is present", () => {
      const transcriber = createTranscriber(
        { groqApiKey: "gsk_test", openrouterApiKey: "sk-or-test" },
        "openrouter",
      );
      expect(transcriber.logLabel).toBe("OpenRouter API");
      expect(transcriber.limits).toEqual(OPENROUTER_LIMITS);
    });

    it("should throw error when provider is 'openrouter' but key is missing", () => {
      expect(() => createTranscriber({ groqApiKey: "gsk_test" }, "openrouter")).toThrow(
        "OpenRouter API key is required for OpenRouter transcription.",
      );

      expect(() =>
        createTranscriber({ groqApiKey: "gsk_test", openrouterApiKey: "" }, "openrouter"),
      ).toThrow("OpenRouter API key is required for OpenRouter transcription.");
    });
  });

  describe("end-to-end segment transcription wiring", () => {
    it("requests MAI 2.5 speakers and prefixes numeric word speakers with chunk numbers", async () => {
      const firstWord = { word: "Hello", start: 0, end: 0.5, speaker: 0 };
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(
          jsonResponse(200, {
            words: [firstWord, { word: "There", start: 0.5, end: 1, speaker: 1 }],
            segments: [
              { text: "Hello", start: 0, end: 0.5, speaker: 0 },
              { text: "There", start: 0.5, end: 1, speaker: 1 },
            ],
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse(200, {
            words: [firstWord],
            segments: [{ text: "Hello", start: 0, end: 0.5, speaker: 0 }],
          }),
        );
      const transcriber = createOpenRouterTranscriber("test-key", { fetch });
      const result = await transcribeAudioSegments(
        [audioPathA, audioPathB],
        transcriber,
        false,
        undefined,
        { model: "microsoft/mai-transcribe-2.5", durations: [1, 1], diarize: true },
      );
      expect(fetch).toHaveBeenCalledTimes(2);
      for (const [, init] of fetch.mock.calls) {
        const form = init.body as FormData;
        expect(form.get("model")).toBe("microsoft/mai-transcribe-2.5");
        expect(form.get("diarize")).toBe("true");
      }
      expect(result.entries.map(({ speaker }) => speaker)).toEqual([
        "1/speaker_0",
        "1/speaker_1",
        "2/speaker_0",
      ]);
    });

    it("should normalize 'jpn' to 'ja', apply chunk offsets, and build entries from words", async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce(
          jsonResponse(200, {
            language: "jpn",
            words: [
              { word: "こんにちは", start: 1.0, end: 2.0 },
              { word: "世界", start: 2.5, end: 3.5 },
            ],
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse(200, {
            language: "jpn",
            words: [{ word: "テスト", start: 0.5, end: 1.5 }],
          }),
        );

      const transcriber = createOpenRouterTranscriber("test-openrouter-key", {
        fetch: mockFetch,
      });

      const result = await transcribeAudioSegments(
        [audioPathA, audioPathB],
        transcriber,
        false,
        undefined,
        {
          durations: [300, 120],
        },
      );

      expect(result.detectedLanguage).toBe("ja");
      expect(result.wordChunks).toEqual([
        {
          offsetSeconds: 0,
          words: [
            { text: "こんにちは", start: 1.0, end: 2.0 },
            { text: "世界", start: 2.5, end: 3.5 },
          ],
        },
        {
          offsetSeconds: 300,
          words: [{ text: "テスト", start: 0.5, end: 1.5 }],
        },
      ]);
      expect(result.entries).toEqual(buildEntriesFromWords(result.wordChunks ?? []));
    });
  });
});
