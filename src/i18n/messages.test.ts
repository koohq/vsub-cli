import { describe, expect, it } from "vitest";
import { en } from "./en.js";
import { ja } from "./ja.js";

describe("translation checkpoint messages", () => {
  it.each([
    {
      messages: en,
      hint: "ℹ️ Saved 14/30 chunks of the JA translation. Run the same command again to continue from there.",
      resume: "  ↻ JA: resuming from the cache (14 of 30 chunks already saved)",
    },
    {
      messages: ja,
      hint: "ℹ️ JA の翻訳は 30 チャンクのうち 14 を保存しました。同じコマンドをもう一度実行すると、続きから翻訳します。",
      resume: "  ↻ JA: 途中から再開します（30 チャンクのうち 14 は保存済み）",
    },
  ])("matches the specified hint and resume wording", ({ messages, hint, resume }) => {
    expect(messages.pipeline.translationSaved("JA", 14, 30)).toBe(hint);
    expect(messages.pipeline.translationResuming("JA", 14, 30)).toBe(resume);
  });
});

describe("refinement fallback warnings", () => {
  it.each([
    {
      messages: en,
      expected:
        "⚠️ [2/4] Refinement kept the original text for 1/3 chunks (the model's answer did not match the input lines)",
    },
    {
      messages: ja,
      expected:
        "⚠️ [2/4] 1/3 チャンクはモデルの出力が元の行と対応しなかったため、元のテキストをそのまま使いました",
    },
  ])("describes unmatched input lines", ({ messages, expected }) => {
    expect(messages.pipeline.step2RefineFallbackWarn(1, 3)).toBe(expected);
  });
});

describe("chapter count warnings", () => {
  it.each([
    {
      messages: en,
      expected:
        "Only 2 chapters remain. YouTube shows chapters only when there are at least 3, each 10 seconds or longer.",
    },
    {
      messages: ja,
      expected:
        "チャプターが 2 件しかありません。YouTube でチャプターとして表示されるのは、10 秒以上のチャプターが 3 件以上あるときだけです。",
    },
  ])("localizes the count without the warning symbol", ({ messages, expected }) => {
    expect(messages.chapters.tooFewChapters(2)).toBe(expected);
    expect(messages.chapters.tooFewChapters(1)).toContain("1");
  });
});

describe("keyterms messages", () => {
  it.each([
    {
      messages: en,
      skipped:
        "Keyterms: sending 100 of 105 glossary terms; 5 skipped (over 50 characters or 5 words, containing < > { } [ ] \\, or past the first 100)",
      unsupported:
        'Keyterms are sent only to OpenRouter\'s elevenlabs/scribe models and microsoft/mai-transcribe-2.5; not sent to "other-model".',
      invalid: 'Invalid value for --keyterms: "maybe". Use true or false.',
      label: "Glossary Keyterms",
      defaultValue: "Default (microsoft/mai-transcribe-2.5 only)",
      summaryLabel: "Keyterms",
      summaryValue: "12 terms",
    },
    {
      messages: ja,
      skipped:
        "keyterms: 用語集の 105 語のうち 100 語を送ります。5 語は送りません（50 文字・5 単語を超える、< > { } [ ] \\ を含む、または 100 語より後）",
      unsupported:
        "keyterms は、OpenRouter の elevenlabs/scribe のモデルと microsoft/mai-transcribe-2.5 にだけ送ります。「other-model」には送りません。",
      invalid: '--keyterms の値が正しくありません: "maybe"。true か false を指定してください。',
      label: "用語集の keyterms",
      defaultValue: "既定（microsoft/mai-transcribe-2.5 にだけ送る）",
      summaryLabel: "keyterms",
      summaryValue: "12 語",
    },
  ])("matches the specified keyterms wording", (row) => {
    expect(row.messages.pipeline.keytermsSkipped(100, 105, 5)).toBe(row.skipped);
    expect(row.messages.pipeline.keytermsUnsupported("other-model")).toBe(row.unsupported);
    expect(row.messages.config.invalidKeyterms("maybe")).toBe(row.invalid);
    expect(row.messages.config.showLabels.keyterms).toBe(row.label);
    expect(row.messages.config.keytermsDefault).toBe(row.defaultValue);
    expect(row.messages.summary.keyterms).toBe(row.summaryLabel);
    expect(row.messages.summary.keytermsValue(12)).toBe(row.summaryValue);
  });
});

describe("i18n messages backwards compatibility with Gemini", () => {
  const table = [
    ...[
      { lang: "en", messages: en, suffix: "lines [⚡ Cached]" },
      { lang: "ja", messages: ja, suffix: "行 [⚡ キャッシュ利用]" },
    ].flatMap(({ lang, messages, suffix }) => [
      {
        name: `${lang}.pipeline.step3AllDone cached`,
        actual: messages.pipeline.step3AllDone("Gemini", "JA", 10, true),
        expected: `${messages.pipeline.step3AllDone("Gemini", "JA", 10)} [⚡ ${lang === "en" ? "Cached" : "キャッシュ利用"}]`,
      },
      {
        name: `${lang}.translate.step2Done cached`,
        actual: messages.translate.step2Done("Gemini", "JA", 10, true),
        expected: `🌐 [2/3] Gemini ${lang === "en" ? "translation complete" : "翻訳完了"} (JA) - 10 ${suffix}`,
      },
      {
        name: `${lang}.pipeline.keptAudio`,
        actual: messages.pipeline.keptAudio("sample.m4a"),
        expected: `[--keep-audio] ${lang === "en" ? "Kept intermediate audio file(s)" : "中間音声ファイルを保持"}: sample.m4a`,
      },
    ]),
    // English messages
    {
      name: "en.pipeline.step3TranslatingMulti",
      actual: en.pipeline.step3TranslatingMulti("Gemini", "gemini-3.8-flash", 1, 2, "JA", 1, 3),
      expected:
        "🌐 [3/4] Translating via Gemini (gemini-3.8-flash) (1/2 languages: JA [1/3 chunks])...",
    },
    {
      name: "en.pipeline.step3TranslatingSingle",
      actual: en.pipeline.step3TranslatingSingle("Gemini", "gemini-3.8-flash", "JA", 1, 3),
      expected: "🌐 [3/4] Translating into JA via Gemini (gemini-3.8-flash) [1/3 chunks]...",
    },
    {
      name: "en.pipeline.step3AllDone",
      actual: en.pipeline.step3AllDone("Gemini", "JA", 10),
      expected: "🌐 [3/4] Gemini translation complete (JA) - 10 lines",
    },
    {
      name: "en.translate.step2TranslatingMulti",
      actual: en.translate.step2TranslatingMulti("Gemini", "gemini-3.8-flash", 1, 2, "JA", 1, 3),
      expected:
        "🌐 [2/3] Translating via Gemini (gemini-3.8-flash) (1/2 languages: JA [1/3 chunks])...",
    },
    {
      name: "en.translate.step2TranslatingSingle",
      actual: en.translate.step2TranslatingSingle("Gemini", "gemini-3.8-flash", "JA", 1, 3),
      expected: "🌐 [2/3] Translating into JA via Gemini (gemini-3.8-flash) [1/3 chunks]...",
    },
    {
      name: "en.translate.step2Done",
      actual: en.translate.step2Done("Gemini", "JA", 10),
      expected: "🌐 [2/3] Gemini translation complete (JA) - 10 lines",
    },
    {
      name: "en.chapters.step2Generating",
      actual: en.chapters.step2Generating("Gemini", "gemini-3.8-flash", "JA"),
      expected: "Generating chapters with Gemini (gemini-3.8-flash) [JA]...",
    },
    {
      name: "en.summarize.step2Generating",
      actual: en.summarize.step2Generating("Gemini", "gemini-3.8-flash", "JA"),
      expected: "Generating summary with Gemini (gemini-3.8-flash) [JA]...",
    },

    // Japanese messages
    {
      name: "ja.pipeline.step3TranslatingMulti",
      actual: ja.pipeline.step3TranslatingMulti("Gemini", "gemini-3.8-flash", 1, 2, "JA", 1, 3),
      expected: "🌐 [3/4] Gemini (gemini-3.8-flash) で翻訳中 (1/2 言語: JA [1/3 チャンク])...",
    },
    {
      name: "ja.pipeline.step3TranslatingSingle",
      actual: ja.pipeline.step3TranslatingSingle("Gemini", "gemini-3.8-flash", "JA", 1, 3),
      expected: "🌐 [3/4] Gemini (gemini-3.8-flash) で JA に翻訳中 [1/3 チャンク]...",
    },
    {
      name: "ja.pipeline.step3AllDone",
      actual: ja.pipeline.step3AllDone("Gemini", "JA", 10),
      expected: "🌐 [3/4] Gemini 翻訳完了 (JA) - 10 行",
    },
    {
      name: "ja.translate.step2TranslatingMulti",
      actual: ja.translate.step2TranslatingMulti("Gemini", "gemini-3.8-flash", 1, 2, "JA", 1, 3),
      expected: "🌐 [2/3] Gemini (gemini-3.8-flash) で翻訳中 (1/2 言語: JA [1/3 チャンク])...",
    },
    {
      name: "ja.translate.step2TranslatingSingle",
      actual: ja.translate.step2TranslatingSingle("Gemini", "gemini-3.8-flash", "JA", 1, 3),
      expected: "🌐 [2/3] Gemini (gemini-3.8-flash) で JA に翻訳中 [1/3 チャンク]...",
    },
    {
      name: "ja.translate.step2Done",
      actual: ja.translate.step2Done("Gemini", "JA", 10),
      expected: "🌐 [2/3] Gemini 翻訳完了 (JA) - 10 行",
    },
    {
      name: "ja.chapters.step2Generating",
      actual: ja.chapters.step2Generating("Gemini", "gemini-3.8-flash", "JA"),
      expected: "Gemini (gemini-3.8-flash) でチャプターを生成中 [JA]...",
    },
    {
      name: "ja.summarize.step2Generating",
      actual: ja.summarize.step2Generating("Gemini", "gemini-3.8-flash", "JA"),
      expected: "Gemini (gemini-3.8-flash) で要約を生成中 [JA]...",
    },
  ];

  it.each(table)("matches main verbatim for $name", ({ actual, expected }) => {
    expect(actual).toBe(expected);
  });
});

describe("OpenAI-compatible setup messages", () => {
  it.each([
    {
      lang: "en",
      m: en,
      heading: "OpenAI-compatible transcription is not configured:",
      url: "Base URL: set VSUB_OPENAI_COMPATIBLE_STT_BASE_URL or run vsub config set --openai-compatible-stt-base-url <url> (e.g. http://localhost:8000/v1)",
      model:
        "Model: use --stt-model, set VSUB_OPENAI_COMPATIBLE_STT_MODEL, or run vsub config set --openai-compatible-stt-model <model>",
    },
    {
      lang: "ja",
      m: ja,
      heading: "OpenAI 互換の文字起こしが設定されていません:",
      url: "URL: VSUB_OPENAI_COMPATIBLE_STT_BASE_URL を設定するか、vsub config set --openai-compatible-stt-base-url <url> を実行してください（例: http://localhost:8000/v1）",
      model:
        "モデル: --stt-model を付けるか、VSUB_OPENAI_COMPATIBLE_STT_MODEL を設定するか、vsub config set --openai-compatible-stt-model <model> を実行してください",
    },
  ])("matches the specified transcription wording ($lang)", ({ m, heading, url, model }) => {
    expect(m.openaiCompatible.notConfigured("stt")).toBe(heading);
    expect(m.openaiCompatible.baseUrlRequired("stt")).toBe(url);
    expect(m.openaiCompatible.modelRequired("stt")).toBe(model);
  });
  it.each([
    {
      m: en,
      heading: "OpenAI-compatible text generation is not configured:",
      url: "Base URL: set VSUB_OPENAI_COMPATIBLE_LLM_BASE_URL or run vsub config set --openai-compatible-llm-base-url <url> (e.g. http://localhost:11434/v1)",
      model:
        "Model: use --llm-model, set VSUB_OPENAI_COMPATIBLE_LLM_MODEL, or run vsub config set --openai-compatible-llm-model <model>",
    },
    {
      m: ja,
      heading: "OpenAI 互換のテキスト生成が設定されていません:",
      url: "URL: VSUB_OPENAI_COMPATIBLE_LLM_BASE_URL を設定するか、vsub config set --openai-compatible-llm-base-url <url> を実行してください（例: http://localhost:11434/v1）",
      model:
        "モデル: --llm-model を付けるか、VSUB_OPENAI_COMPATIBLE_LLM_MODEL を設定するか、vsub config set --openai-compatible-llm-model <model> を実行してください",
    },
  ])("matches the specified text generation wording", ({ m, heading, url, model }) => {
    expect(m.openaiCompatible.notConfigured("llm")).toBe(heading);
    expect(m.openaiCompatible.baseUrlRequired("llm")).toBe(url);
    expect(m.openaiCompatible.modelRequired("llm")).toBe(model);
  });
});
