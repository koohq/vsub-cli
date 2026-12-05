import { describe, expect, it } from "vitest";
import {
  continuesQuotedSentence,
  findBracketSpans,
  formatSrtTime,
  formatSrtTimeMs,
  isCjkText,
  mergeBilingualEntries,
  parseSrt,
  parseSrtTime,
  reflowSrtEntries,
  splitIntoPhraseSegments,
  splitIntoWordSegments,
  stringifySrt,
} from "./srt.js";

describe("srt.ts", () => {
  describe("findBracketSpans", () => {
    it.each<[string, number, [number, number][]]>([
      [
        "「肌（はだ）タイツ」",
        10,
        [
          [0, 10],
          [2, 6],
        ],
      ],
      ["「肌（はだ）タイツ」", 9, [[2, 6]]],
      ["」a「", 10, []],
      ["「a）」", 10, [[0, 4]]],
      ["「（a」）", 10, [[0, 4]]],
      ["😀(a)", 3, [[2, 5]]],
      ["’", 10, []],
    ])("finds paired brackets in %s with a limit of %s", (text, maxLength, expected) => {
      expect(findBracketSpans(text, maxLength).sort(([a], [b]) => a - b)).toEqual(expected);
    });
  });

  describe("continuesQuotedSentence", () => {
    it.each([
      ["ないの？", "って思う", true],
      ["すごい！」", "という声", true],
      ["行こう。」", "と言った", true],
      ["本当？", "とか言って", true],
      ["何これ？", "みたいな", true],
      ["本当?』】  ", "  なんて言った", true],
      ["すごい．）", "などと言った", true],
      ["何!", "っていう場合", true],
      ["本当？", "とても良い", false],
      ["終わりです。", "ということで", false],
      ["何？", "でも", false],
      ["すごい", "って思う", false],
      ["Really?", "and then", false],
      ["真的吗？", "他说", false],
      ["本当？", "  ", false],
    ])("checks %j followed by %j", (before, after, expected) => {
      expect(continuesQuotedSentence(before, after)).toBe(expected);
    });
  });

  describe("splitIntoWordSegments", () => {
    it.each([
      ["駅前のお店で価格を調べる", "価格"],
      ["车站附近的商店比较了价格区间", "价格"],
      ["오늘 아침에 시장에서 과일을 샀어요", " "],
      ["AI画像の価格を調べる。", "AI"],
    ])("preserves every segment of %s", (text, word) => {
      const segments = splitIntoWordSegments(text);
      expect(segments).toContain(word);
      expect(segments.join("")).toBe(text);
    });

    it("returns no segments for empty text", () => {
      expect(splitIntoWordSegments("")).toEqual([]);
    });
  });

  describe("splitIntoPhraseSegments", () => {
    it.each([
      [
        "駅前のお店で価格帯とか品質とかを比べてみたんですよね",
        ["駅前の", "お店で", "価格帯とか", "品質とかを", "比べてみたんですよね"],
      ],
      [
        "これは本当に大事なことなので覚えておいてください",
        ["これは", "本当に", "大事な", "ことなので", "覚えておいてください"],
      ],
      [
        "今日は雨が降っていたのでずっと家にいました",
        ["今日は", "雨が", "降っていたので", "ずっと", "家に", "いました"],
      ],
      [
        "これは『「テスト」』ですね、ご飯とAI画像を確認する",
        ["これは", "『", "「", "テスト」』ですね", "、", "ご飯と", "AI画像を", "確認する"],
      ],
      ["とにかくこのキャラだけを", ["とにかく", "このキャラだけを"]],
      ["そのお店で買ったそのケーキは", ["そのお店で", "買った", "そのケーキは"]],
      ["こういう解説動画を", ["こういう解説動画を"]],
      ["この、", ["この", "、"]],
    ])("groups the segments of %s and preserves the text", (text, expected) => {
      const segments = splitIntoPhraseSegments(text);
      expect(segments).toEqual(expected);
      expect(segments.join("")).toBe(text);
    });

    it.each(["车站附近的商店比较了价格区间", "오늘 아침에 시장에서 과일을 샀어요", "AI images"])(
      "keeps the word segments of %s when there is no kana",
      (text) => {
        expect(splitIntoPhraseSegments(text)).toEqual(splitIntoWordSegments(text));
      },
    );

    it("returns no segments for empty text", () => {
      expect(splitIntoPhraseSegments("")).toEqual([]);
    });
  });

  describe("parseSrt", () => {
    it("should parse standard SRT content correctly", () => {
      const srtText = `1
00:00:01,000 --> 00:00:04,000
Hello world

2
00:00:05,500 --> 00:00:08,000
This is a test subtitle.`;

      const entries = parseSrt(srtText);
      expect(entries).toEqual([
        {
          id: 1,
          startTime: "00:00:01,000",
          endTime: "00:00:04,000",
          text: "Hello world",
        },
        {
          id: 2,
          startTime: "00:00:05,500",
          endTime: "00:00:08,000",
          text: "This is a test subtitle.",
        },
      ]);
    });

    it("should handle multi-line subtitle text", () => {
      const srtText = `1
00:00:01,000 --> 00:00:04,000
Line one
Line two
Line three`;

      const entries = parseSrt(srtText);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.text).toBe("Line one\nLine two\nLine three");
    });

    it("should normalize dot separators in timestamps to commas", () => {
      const srtText = `1
00:00:01.250 --> 00:00:04.750
Testing dot millisecond format`;

      const entries = parseSrt(srtText);
      expect(entries).toEqual([
        {
          id: 1,
          startTime: "00:00:01,250",
          endTime: "00:00:04,750",
          text: "Testing dot millisecond format",
        },
      ]);
    });

    it("should handle CRLF (Windows) line endings", () => {
      const srtText =
        "1\r\n00:00:01,000 --> 00:00:03,000\r\nHello\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\nWorld";

      const entries = parseSrt(srtText);
      expect(entries).toHaveLength(2);
      expect(entries[0]?.text).toBe("Hello");
      expect(entries[1]?.text).toBe("World");
    });

    it("should ignore invalid or malformed blocks", () => {
      const srtText = `Invalid block without timestamp

1
00:00:01,000 --> 00:00:03,000
Valid item

Not a number
00:00:04,000 --> 00:00:06,000
Invalid ID

2
invalid-time-format
Invalid time`;

      const entries = parseSrt(srtText);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.id).toBe(1);
      expect(entries[0]?.text).toBe("Valid item");
    });

    it("should return an empty array for empty or whitespace-only input", () => {
      expect(parseSrt("")).toEqual([]);
      expect(parseSrt("   \n\n\r\n   ")).toEqual([]);
    });
  });

  describe("stringifySrt", () => {
    it("should format SrtEntry array into valid SRT string", () => {
      const entries = [
        {
          id: 1,
          startTime: "00:00:01,000",
          endTime: "00:00:04,000",
          text: "First entry",
        },
        {
          id: 2,
          startTime: "00:00:05,000",
          endTime: "00:00:08,000",
          text: "Second entry",
        },
      ];

      const expected = `1
00:00:01,000 --> 00:00:04,000
First entry

2
00:00:05,000 --> 00:00:08,000
Second entry
`;

      expect(stringifySrt(entries)).toBe(expected);
    });

    it("should assign sequential IDs if id is 0 or undefined", () => {
      const entries = [
        {
          id: 0,
          startTime: "00:00:01,000",
          endTime: "00:00:02,000",
          text: "Zero ID entry",
        },
      ];

      const result = stringifySrt(entries);
      expect(result).toContain("1\n00:00:01,000 --> 00:00:02,000\nZero ID entry");
    });

    it("should maintain roundtrip parity between stringifySrt and parseSrt", () => {
      const originalEntries = [
        {
          id: 1,
          startTime: "00:00:01,000",
          endTime: "00:00:04,000",
          text: "Hello",
        },
        {
          id: 2,
          startTime: "00:00:05,000",
          endTime: "00:00:08,000",
          text: "World\nMultiple lines",
        },
      ];

      const srtString = stringifySrt(originalEntries);
      const parsed = parseSrt(srtString);
      expect(parsed).toEqual(originalEntries);
    });
  });

  describe("mergeBilingualEntries", () => {
    it("should merge original and translated entries with original-first by default", () => {
      const original = [
        { id: 1, startTime: "00:00:01,000", endTime: "00:00:04,000", text: "Hello" },
        { id: 2, startTime: "00:00:05,000", endTime: "00:00:08,000", text: "Goodbye" },
      ];
      const translated = [
        { id: 1, startTime: "00:00:01,000", endTime: "00:00:04,000", text: "こんにちは" },
        { id: 2, startTime: "00:00:05,000", endTime: "00:00:08,000", text: "さようなら" },
      ];

      const merged = mergeBilingualEntries(original, translated);
      expect(merged).toEqual([
        { id: 1, startTime: "00:00:01,000", endTime: "00:00:04,000", text: "Hello\nこんにちは" },
        { id: 2, startTime: "00:00:05,000", endTime: "00:00:08,000", text: "Goodbye\nさようなら" },
      ]);
    });

    it("should respect target-first order when specified", () => {
      const original = [
        { id: 1, startTime: "00:00:01,000", endTime: "00:00:04,000", text: "Hello" },
      ];
      const translated = [
        { id: 1, startTime: "00:00:01,000", endTime: "00:00:04,000", text: "こんにちは" },
      ];

      const merged = mergeBilingualEntries(original, translated, { order: "target-first" });
      expect(merged).toEqual([
        { id: 1, startTime: "00:00:01,000", endTime: "00:00:04,000", text: "こんにちは\nHello" },
      ]);
    });

    it("should support custom separator", () => {
      const original = [
        { id: 1, startTime: "00:00:01,000", endTime: "00:00:04,000", text: "Hello" },
      ];
      const translated = [
        { id: 1, startTime: "00:00:01,000", endTime: "00:00:04,000", text: "こんにちは" },
      ];

      const merged = mergeBilingualEntries(original, translated, { separator: " / " });
      expect(merged[0]?.text).toBe("Hello / こんにちは");
    });

    it("should avoid duplicate lines if original and translated text are identical", () => {
      const original = [
        { id: 1, startTime: "00:00:01,000", endTime: "00:00:04,000", text: "Google" },
      ];
      const translated = [
        { id: 1, startTime: "00:00:01,000", endTime: "00:00:04,000", text: "Google" },
      ];

      const merged = mergeBilingualEntries(original, translated);
      expect(merged[0]?.text).toBe("Google");
    });

    it("should handle missing or empty translated entry gracefully", () => {
      const original = [
        { id: 1, startTime: "00:00:01,000", endTime: "00:00:04,000", text: "Hello" },
        { id: 2, startTime: "00:00:05,000", endTime: "00:00:08,000", text: "World" },
      ];
      const translated = [{ id: 1, startTime: "00:00:01,000", endTime: "00:00:04,000", text: "" }];

      const merged = mergeBilingualEntries(original, translated);
      expect(merged[0]?.text).toBe("Hello");
      expect(merged[1]?.text).toBe("World");
    });

    it("should handle empty originalEntries", () => {
      expect(mergeBilingualEntries([], [])).toEqual([]);
    });
  });

  describe("time formatting and parsing", () => {
    it("should parse standard SRT timestamps into milliseconds", () => {
      expect(parseSrtTime("00:01:02,500")).toBe(62500);
      expect(parseSrtTime("01:00:00.000")).toBe(3600000);
      expect(parseSrtTime("00:00:00,000")).toBe(0);
      expect(parseSrtTime("invalid")).toBe(0);
    });

    it("should format milliseconds into standard SRT format", () => {
      expect(formatSrtTimeMs(62500)).toBe("00:01:02,500");
      expect(formatSrtTimeMs(0)).toBe("00:00:00,000");
      expect(formatSrtTimeMs(3661001)).toBe("01:01:01,001");
    });

    it("should format seconds into standard SRT format", () => {
      expect(formatSrtTime(62.5)).toBe("00:01:02,500");
      expect(formatSrtTime(0)).toBe("00:00:00,000");
    });

    it("should correctly identify CJK text", () => {
      expect(isCjkText("こんにちは世界")).toBe(true);
      expect(isCjkText("これはテストです。")).toBe(true);
      expect(isCjkText("你好世界")).toBe(true);
      expect(isCjkText("안녕하세요")).toBe(true);
      expect(isCjkText("Hello world!")).toBe(false);
      expect(isCjkText("12345 67890 !?")).toBe(false);
    });
  });

  describe("reflowSrtEntries", () => {
    function reflow(text: string, maxLength: number) {
      return reflowSrtEntries(
        [{ id: 1, startTime: "00:00:01,000", endTime: "00:00:05,000", text }],
        { maxLength },
      );
    }

    it.each([
      [
        "今日は晴れ。どこに行くの？って聞いた。",
        15,
        ["今日は晴れ。", "どこに行くの？って聞いた。"],
      ],
      ["朝でした。「すごい！」って思った。", 15, ["朝でした。", "「すごい！」って思った。"]],
      ["「はい。」それから帰る。", 8, ["「はい。」", "それから帰る。"]],
      ["駅前ではどこに行くの？って聞いた。", 12, ["駅前ではどこに", "行くの？って聞いた。"]],
      ["行きませんか？って聞く。", 7, ["行きません", "か？って聞く。"]],
    ])("keeps Japanese sentence boundaries and quotation units in %s", (text, maxLength, lines) => {
      const actualLines = reflow(text, maxLength).map((entry) => entry.text);
      expect(actualLines).toEqual(lines);
      expect(actualLines.join("")).toBe(text);
    });

    it.each([
      ["「你好！」我们出发吧。", 7, ["「你好！」", "我们出发吧。"]],
      ["「안녕！」그럼가자。", 6, ["「안녕！」", "그럼가자。"]],
      [
        "他问：「你去哪里？」我说：「我去学校。」然后我们一起走了。",
        14,
        ["他问：「你去哪里？」", "我说：「我去学校。」", "然后我们一起走了。"],
      ],
    ])(
      "keeps closing brackets with their sentence without kana in %s",
      (text, maxLength, lines) => {
        const actualLines = reflow(text, maxLength).map((entry) => entry.text);
        expect(actualLines).toEqual(lines);
        expect(actualLines.join("")).toBe(text);
      },
    );

    it.each([
      [
        "友達が「この店のケーキは本当においしい！」と言っていたので行ってみた",
        20,
        ["友達が", "「この店のケーキは本当においしい！」と", "言っていたので行ってみた"],
      ],
      [
        "先生は「はい、わかりました」と答えてから静かに教室を出ていった",
        14,
        ["先生は", "「はい、わかりました」と", "答えてから静かに教室を", "出ていった"],
      ],
      [
        "必要なのは「マスク・タイツ・衣装」の三つで準備は簡単です",
        14,
        ["必要なのは", "「マスク・タイツ・衣装」の", "三つで準備は簡単です"],
      ],
      [
        "今日は晴れていた。「すごい！本当に？」彼はそう言った。",
        14,
        ["今日は晴れていた。", "「すごい！本当に？」", "彼はそう言った。"],
      ],
      [
        "「今日は朝から雨が降っていたので駅まで歩くのが大変だった」と彼は言った",
        12,
        ["「今日は朝から雨が", "降っていたので駅まで", "歩くのが大変だった」と", "彼は言った"],
      ],
      [
        "駅前に「新しいお店（パン屋さん）」ができたので行ってみた",
        14,
        ["駅前に「新しいお店", "（パン屋さん）」ができたので", "行ってみた"],
      ],
      [
        "とにかくこのキャラだけを完璧に再現したいと思っています",
        12,
        ["とにかく", "このキャラだけを完璧に", "再現したいと", "思っています"],
      ],
      [
        "そのお店で買ったそのケーキはとてもおいしかった",
        10,
        ["そのお店で買った", "そのケーキは", "とてもおいしかった"],
      ],
      ["他说「你好、我们走吧」然后离开了房间", 8, ["他说「你好、", "我们走吧」然后", "离开了房间"]],
    ])("packs bracketed text and Japanese modifiers in %s", (text, maxLength, lines) => {
      const actualLines = reflow(text, maxLength).map((entry) => entry.text);
      expect(actualLines).toEqual(lines);
      expect(actualLines.join("")).toBe(text);
    });

    it("keeps English reflow around quotation marks", () => {
      expect(
        reflow("They said “wait, please” and then left the room quickly after that.", 30).map(
          (entry) => entry.text,
        ),
      ).toEqual(["They said “wait,", "please” and then left the", "room quickly after that."]);
    });

    it.each([
      { text: "駅前のお店で価格を調べる", maxLength: 7, lines: ["駅前のお店で", "価格を調べる"] },
      {
        text: "车站附近的商店比较了价格区间",
        maxLength: 6,
        lines: ["车站附近的", "商店比较了", "价格区间"],
      },
    ])(
      "reflows $text at word boundaries with continuous timestamps",
      ({ text, maxLength, lines }) => {
        const result = reflow(text, maxLength);
        const actualLines = result.map((entry) => entry.text);
        expect(actualLines).toEqual(lines);
        expect(actualLines.join("")).toBe(text);
        expect(result[0]?.startTime).toBe("00:00:01,000");
        expect(result.at(-1)?.endTime).toBe("00:00:05,000");
        const segments = new Intl.Segmenter("ja", { granularity: "word" }).segment(text);
        let offset = 0;
        for (const [index, entry] of result.entries()) {
          expect(entry.text.length).toBeLessThanOrEqual(maxLength);
          expect(segments.containing(offset)?.index).toBe(offset);
          if (index > 0) expect(entry.startTime).toBe(result[index - 1]?.endTime);
          offset += entry.text.length;
        }
      },
    );

    it("splits only the overlong word and packs its remainder with the next word", () => {
      expect(reflow("新しいコンピューターを学ぶ", 5).map((entry) => entry.text)).toEqual([
        "新しい",
        "コンピュー",
        "ターを学ぶ",
      ]);
    });

    it.each([
      {
        text: "駅前のお店で価格帯とか品質とかを比べてみたんですよね",
        maxLength: 10,
        lines: ["駅前のお店で", "価格帯とか品質とかを", "比べてみたんですよね"],
      },
      {
        text: "これは「テスト」です",
        maxLength: 9,
        lines: ["これは", "「テスト」です"],
      },
      {
        text: "価格帯とか",
        maxLength: 4,
        lines: ["価格帯", "とか"],
      },
    ])("packs Japanese phrases or falls back to words in $text", ({ text, maxLength, lines }) => {
      const actualLines = reflow(text, maxLength).map((entry) => entry.text);
      expect(actualLines).toEqual(lines);
      expect(actualLines.join("")).toBe(text);
    });

    it.each([
      ["駅前で「価格」…", ["駅前で", "「価格」…"]],
      ["駅前のお店「価格」", ["駅前のお店", "「価格」"]],
      ["駅前のお店で…見る", ["駅前の", "お店で…見る"]],
    ])("keeps brackets and punctuation with adjacent words in %s", (text, lines) => {
      expect(reflow(text, 6).map((entry) => entry.text)).toEqual(lines);
    });

    it("keeps Korean spaces inside lines and trims them at line breaks", () => {
      expect(reflow("오늘 아침에 시장에서 과일을 샀어요", 8).map((entry) => entry.text)).toEqual([
        "오늘 아침에",
        "시장에서 과일을",
        "샀어요",
      ]);
    });

    it("should return empty array for empty input", () => {
      expect(reflowSrtEntries([])).toEqual([]);
    });

    it("should respect noReflow: true and return entries unchanged", () => {
      const longText =
        "This is an extremely long subtitle entry that definitely exceeds standard length limits and would normally be split into multiple smaller segments.";
      const entries = [
        {
          id: 1,
          startTime: "00:00:01,000",
          endTime: "00:00:15,000",
          text: longText,
        },
      ];

      const result = reflowSrtEntries(entries, { noReflow: true });
      expect(result).toHaveLength(1);
      expect(result[0]?.text).toBe(longText);
    });

    it("should keep short entries unchanged", () => {
      const entries = [
        {
          id: 1,
          startTime: "00:00:01,000",
          endTime: "00:00:03,000",
          text: "Short subtitle.",
        },
        {
          id: 2,
          startTime: "00:00:04,000",
          endTime: "00:00:06,000",
          text: "Another short one.",
        },
      ];

      const result = reflowSrtEntries(entries);
      expect(result).toEqual(entries);
    });

    it("should split long English entry with sentences and preserve boundary times", () => {
      const entries = [
        {
          id: 1,
          startTime: "00:00:00,000",
          endTime: "00:00:12,000",
          text: "In this tutorial we will learn how to configure containers. Then we will deploy them to Kubernetes clusters for scalable production use.",
        },
      ];

      const result = reflowSrtEntries(entries, { maxLength: 70 });
      expect(result.length).toBeGreaterThanOrEqual(2);

      // Verify timing continuity and bounds
      expect(result[0]?.startTime).toBe("00:00:00,000");
      expect(result[result.length - 1]?.endTime).toBe("00:00:12,000");

      for (let i = 0; i < result.length - 1; i++) {
        expect(result[i]?.endTime).toBe(result[i + 1]?.startTime);
      }

      // Check IDs are sequential 1, 2, ...
      result.forEach((entry, idx) => {
        expect(entry.id).toBe(idx + 1);
      });
    });

    it("should split long English entry at commas without breaking words", () => {
      const text =
        "Today we are discussing Docker architecture, container orchestration systems, continuous integration pipelines, and cloud monitoring tools.";
      const entries = [
        {
          id: 5,
          startTime: "00:01:00,000",
          endTime: "00:01:14,000",
          text,
        },
      ];

      const result = reflowSrtEntries(entries, { maxLength: 60 });
      expect(result.length).toBeGreaterThanOrEqual(2);

      // Check that all words are intact and no weird cutoffs
      const reconstructed = result.map((r) => r.text).join(" ");
      expect(reconstructed).toContain("Docker architecture");
      expect(reconstructed).toContain("container orchestration systems");
      expect(reconstructed).toContain("cloud monitoring tools");

      result.forEach((entry) => {
        expect(entry.text.length).toBeLessThanOrEqual(65);
      });
    });

    it("should split long Japanese text at punctuation marks with CJK default maxLength", () => {
      const text =
        "皆さんこんにちは。今回はDockerとKubernetesを使った最新のクラウドデプロイ手法について、初心者向けにわかりやすく解説していきます。";
      const entries = [
        {
          id: 1,
          startTime: "00:00:00,000",
          endTime: "00:00:10,000",
          text,
        },
      ];

      const result = reflowSrtEntries(entries);
      expect(result.length).toBeGreaterThanOrEqual(2);

      expect(result[0]?.startTime).toBe("00:00:00,000");
      expect(result[result.length - 1]?.endTime).toBe("00:00:10,000");

      // Verify continuity
      for (let i = 0; i < result.length - 1; i++) {
        expect(result[i]?.endTime).toBe(result[i + 1]?.startTime);
      }
    });

    it("should split entries exceeding maxDuration even if text is moderate length", () => {
      const entries = [
        {
          id: 1,
          startTime: "00:00:00,000",
          endTime: "00:00:18,000", // 18 seconds duration
          text: "First topic of discussion. Second important point to consider. Third closing thought.",
        },
      ];

      const result = reflowSrtEntries(entries, { maxDuration: 6 });
      expect(result.length).toBeGreaterThanOrEqual(3);
      expect(result[0]?.startTime).toBe("00:00:00,000");
      expect(result[result.length - 1]?.endTime).toBe("00:00:18,000");
    });

    it("should safely split single unbroken strings exceeding maxLength", () => {
      const longUrl =
        "https://example.com/very/long/unbroken/path/that/exceeds/the/max/character/limit/test";
      const entries = [
        {
          id: 1,
          startTime: "00:00:00,000",
          endTime: "00:00:06,000",
          text: longUrl,
        },
      ];

      const result = reflowSrtEntries(entries, { maxLength: 30 });
      expect(result.length).toBeGreaterThanOrEqual(2);
      expect(result[0]?.text.length).toBeLessThanOrEqual(30);
      expect(result[0]?.startTime).toBe("00:00:00,000");
      expect(result[result.length - 1]?.endTime).toBe("00:00:06,000");
    });

    it("should split multi-line entry if exceeding length", () => {
      const entries = [
        {
          id: 1,
          startTime: "00:00:00,000",
          endTime: "00:00:08,000",
          text: "Line one of subtitle that is fairly long and detailed\nLine two of subtitle that also contains important information",
        },
      ];

      const result = reflowSrtEntries(entries, { maxLength: 50 });
      expect(result.length).toBeGreaterThanOrEqual(2);
      expect(result[0]?.text).toContain("Line one");
      expect(result.some((r) => r.text.includes("Line two"))).toBe(true);
    });
  });
});
