import { describe, expect, it } from "vitest";
import { formatSrtTime, type SrtEntry } from "../srt.js";
import type { TimedText } from "./transcriber.js";
import { buildEntriesFromWords, type WordChunk, type WordSegmentationOptions } from "./words.js";

const KANA = "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほ";

describe("speaker segmentation", () => {
  it.each([false, true])("cuts speaker changes with noLimits=%s", (noLimits) => {
    const words = [
      { ...w(0, 0.4, "Hello"), speaker: "speaker_0" },
      { ...w(0.4, 0.8, "there"), speaker: "speaker_1" },
    ];
    expect(build(words, { noLimits }).map((e) => [e.text, e.speaker])).toEqual([
      ["Hello", "speaker_0"],
      ["there", "speaker_1"],
    ]);
    expect(buildEntriesFromWords([chunk(words), chunk(words, 300)]).map((e) => e.speaker)).toEqual([
      "1/speaker_0",
      "1/speaker_1",
      "2/speaker_0",
      "2/speaker_1",
    ]);
    expect(words[0]?.speaker).toBe("speaker_0");
  });
  it("keeps unknown speakers together and retains the first known speaker", () => {
    const result = build([
      w(0, 0.2, "Hello"),
      { ...w(0.2, 0.4, "there"), speaker: "speaker_1" },
      w(0.4, 0.6, "friend"),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]?.speaker).toBe("speaker_1");
    expect(build([w(0, 0.3, "Hello")])[0]).not.toHaveProperty("speaker");
  });
  it("keeps the destination speaker when attaching punctuation", () => {
    const result = build([
      { ...w(0, 0.1, "「"), speaker: "other" },
      { ...w(0.1, 0.3, "Hello"), speaker: "speaker_0" },
      { ...w(0.3, 0.4, "!"), speaker: "other" },
    ]);
    expect(result[0]).toMatchObject({ text: "「Hello!", speaker: "speaker_0" });
  });
});

/** Builds one word: `[start-end] text` in seconds. */
function w(start: number, end: number, text: string): TimedText {
  return { start, end, text };
}

/** Builds one word per character, each lasting 0.1 seconds. */
function characterWords(text: string, start: number, speaker?: string): TimedText[] {
  return Array.from(text, (character, i) => ({
    ...w(start + i / 10, start + (i + 1) / 10, character),
    speaker,
  }));
}

/** Builds `count` one-character words, `step` seconds each, starting at `startSec`. */
function kanaWords(count: number, startSec: number, step = 0.1): TimedText[] {
  return Array.from({ length: count }, (_, i) =>
    w(startSec + i * step, startSec + (i + 1) * step, KANA[i % KANA.length] ?? ""),
  );
}

/** Builds `count` words `w<from>`..., `step` seconds each, with no gaps. */
function latinWords(from: number, count: number, startSec: number, step = 0.5): TimedText[] {
  return Array.from({ length: count }, (_, i) =>
    w(startSec + i * step, startSec + (i + 1) * step, `w${from + i}`),
  );
}

function chunk(words: TimedText[], offsetSeconds = 0): WordChunk {
  return { offsetSeconds, words };
}

/** Expected entry: `[start-end] text` in seconds. */
type Expected = [start: number, end: number, text: string];

function entries(expected: Expected[]): SrtEntry[] {
  return expected.map(([start, end, text], i) => ({
    id: i + 1,
    startTime: formatSrtTime(start),
    endTime: formatSrtTime(end),
    text,
  }));
}

/** Builds from a single chunk at offset 0. */
function build(words: TimedText[], options?: WordSegmentationOptions): SrtEntry[] {
  return buildEntriesFromWords([chunk(words)], options);
}

function timedPieces(pieces: string[], gaps: ReadonlyMap<number, number>): TimedText[] {
  let time = 0;
  return pieces.map((piece, index) => {
    time += gaps.get(index) ?? 0;
    const word = w(time, time + 0.1, piece);
    time = word.end;
    return word;
  });
}

describe("buildEntriesFromWords", () => {
  describe("punctuation at the start of mixed words", () => {
    it.each<{
      name: string;
      words: TimedText[];
      expected: Expected[];
      options?: WordSegmentationOptions | undefined;
    }>([
      {
        name: "moves a sentence end before a number with an internal comma",
        words: [
          ...characterWords("今日は雨です", 0),
          w(1.3, 1.5, "。2、3"),
          ...characterWords("日は続きます", 1.5),
          w(2.1, 2.1, "。"),
        ],
        expected: [
          [0, 1.3, "今日は雨です。"],
          [1.3, 2.1, "2、3日は続きます。"],
        ],
      },
      {
        name: "cuts after a moved Japanese comma followed by a 0.9s pause",
        words: [
          ...characterWords("その背景にあるのが", 0),
          w(1.8, 2, "、100"),
          ...characterWords("年前の出来事です", 2),
          w(2.8, 2.8, "。"),
        ],
        expected: [
          [0, 1.8, "その背景にあるのが、"],
          [1.8, 2.8, "100年前の出来事です。"],
        ],
      },
      {
        name: "moves the start forward when a split word contains a long pause",
        words: [
          ...characterWords("思えない", 0),
          w(0.4, 4.4, "。C"),
          ...characterWords("ランクなら逃げてくる", 4.4),
          w(5.4, 5.4, "。"),
        ],
        expected: [
          [0, 0.5, "思えない。"],
          [2.9, 5.4, "Cランクなら逃げてくる。"],
        ],
      },
      {
        name: "preserves the start of a shorter split word",
        words: [
          ...characterWords("思えない", 0),
          w(0.4, 1.4, "。C"),
          ...characterWords("ランクなら逃げてくる", 1.4),
          w(2.4, 2.4, "。"),
        ],
        expected: [
          [0, 0.4, "思えない。"],
          [0.4, 2.4, "Cランクなら逃げてくる。"],
        ],
      },
      {
        name: "moves a Chinese sentence end",
        words: [
          ...characterWords("今天下雨", 0),
          w(0.9, 1.1, "。2"),
          ...characterWords("天后放晴", 1.1),
          w(1.5, 1.5, "。"),
        ],
        expected: [
          [0, 0.9, "今天下雨。"],
          [0.9, 1.5, "2天后放晴。"],
        ],
      },
      {
        name: "favors a moved Chinese comma when splitting by length",
        words: [
          ...characterWords("我们明天出发", 0),
          w(0.6, 0.8, "，3"),
          ...characterWords("点在门口见", 0.8),
          w(1.3, 1.3, "。"),
        ],
        options: { maxLength: 8 },
        expected: [
          [0, 0.6, "我们明天出发，"],
          [0.6, 1.3, "3点在门口见。"],
        ],
      },
      {
        name: "moves an ASCII question mark",
        words: [
          ...characterWords("本当にそう", 0),
          w(0.8, 1, "?次"),
          ...characterWords("は行こう", 1),
        ],
        expected: [
          [0, 0.8, "本当にそう?"],
          [0.8, 1.4, "次は行こう"],
        ],
      },
      {
        name: "moves a closing bracket after a sentence end",
        words: [
          w(0, 0.1, "「"),
          ...characterWords("行くよ", 0.1),
          w(0.4, 0.4, "。"),
          w(0.6, 0.8, "」次"),
          ...characterWords("は来週です", 0.8),
          w(1.3, 1.3, "。"),
        ],
        expected: [
          [0.1, 0.6, "「行くよ。」"],
          [0.6, 1.3, "次は来週です。"],
        ],
      },
      {
        name: "keeps ellipses, middle dots and waves with the following text",
        words: [
          ...characterWords("そうです", 0),
          w(0.4, 0.4, "。"),
          w(0.6, 0.8, "…そう"),
          w(0.8, 1, "・スミス"),
          w(1, 1.2, "〜ね"),
        ],
        expected: [
          [0, 0.6, "そうです。"],
          [0.6, 1.2, "…そう・スミス〜ね"],
        ],
      },
      {
        name: "keeps mixed punctuation on the first word of a chunk",
        words: [w(0, 0.2, "。2"), ...characterWords("日です", 0.2)],
        expected: [[0, 0.5, "。2日です"]],
      },
      {
        name: "keeps punctuation within a number",
        words: [
          ...characterWords("雨は", 0),
          w(0.2, 0.4, "2、3"),
          ...characterWords("日続く", 0.4),
        ],
        expected: [[0, 0.7, "雨は2、3日続く"]],
      },
      {
        name: "moves the entire punctuation prefix and trims the remainder with reversed times",
        words: [w(0, 0.5, "「行くよ"), w(0.6, 0.5, "!?」 次"), w(1.55, 1.95, "は来週です")],
        expected: [
          [0, 0.6, "「行くよ!?」"],
          [0.6, 1.95, "次は来週です"],
        ],
      },
      {
        name: "keeps mixed punctuation with a pending opening bracket",
        words: [w(0, 0.5, "そうです"), w(0.5, 0.5, "「"), w(0.6, 1.1, "。次です」")],
        expected: [[0, 1.1, "そうです「。次です」"]],
      },
    ])("$name", ({ words, expected, options }) => {
      expect(build(words, options)).toEqual(entries(expected));
    });

    it("moves punctuation across a speaker change and retains both speakers", () => {
      const words = [
        ...characterWords("今日は雨です", 0, "speaker_0"),
        { ...w(0.9, 1.1, "。2"), speaker: "speaker_1" },
        ...characterWords("日は続く", 1.1, "speaker_1"),
      ];
      const expected = entries([
        [0, 0.9, "今日は雨です。"],
        [0.9, 1.5, "2日は続く"],
      ]);
      expect(build(words)).toEqual(
        expected.map((entry, index) => ({ ...entry, speaker: `speaker_${index}` })),
      );
    });

    it.each<[string[], string]>([
      [["at", "7", ".45,", "and"], "at 7 .45, and"],
      [["3", ",000", "yen."], "3 ,000 yen."],
      [["double", "-check", "the", "o", "'clock"], "double -check the o 'clock"],
      [["only", "$20", "if", '"Fair', 'enough."'], 'only $20 if "Fair enough."'],
      [["Mr", ".Smith", "is", ";here"], "Mr .Smith is ;here"],
      [["at", "7", ":30"], "at 7 :30"],
    ])("keeps ASCII continuations and other prefixes in %j", (pieces, expected) => {
      const words = pieces.map((piece, index) => w(index * 0.3, (index + 1) * 0.3, piece));
      expect(build(words)).toEqual(entries([[0, pieces.length * 0.3, expected]]));
    });
  });

  describe("Japanese bracket spans and modifiers", () => {
    it.each<[string, string, number, string[]]>([
      [
        "昨日の夜に友達から「うん、",
        "今から行くね」というメッセージが届いたので駅まで迎えに行った",
        0.3,
        [
          "昨日の夜に友達から「うん、今から行くね」という",
          "メッセージが届いたので駅まで迎えに行った",
        ],
      ],
      [
        "「すごい！",
        "本当に？」彼はそう言って笑った。",
        0,
        ["「すごい！本当に？」", "彼はそう言って笑った。"],
      ],
      [
        "「私の答え、",
        "次をどうぞ」と彼は言った。",
        0.8,
        ["「私の答え、次をどうぞ」と彼は言った。"],
      ],
      [
        "「今日は朝から雨が降っていたので駅まで歩くのが本当に大変だった！",
        "明日は晴れるといいな」と彼は言った。",
        0,
        [
          "「今日は朝から雨が降っていたので駅まで歩くのが本当に大変だった！",
          "明日は晴れるといいな」と彼は言った。",
        ],
      ],
      [
        "「すごい！",
        "本当に？」彼はそう言って笑った。",
        1,
        ["「すごい！", "本当に？」", "彼はそう言って笑った。"],
      ],
      ["「你好！", "我们走吧」他说。", 0, ["「你好！", "我们走吧」他说。"]],
      [
        "駅前のお店でケーキを買ったのでとにかくこの",
        "ケーキだけを今日中に全部食べてしまいたいと思う",
        0.3,
        [
          "駅前のお店でケーキを買ったのでとにかく",
          "このケーキだけを今日中に全部食べてしまいたいと思う",
        ],
      ],
    ])("segments %s followed by %s with a %s second gap", (before, after, gap, lines) => {
      const words = timedPieces([...before, ...after], new Map([[before.length, gap]]));
      const actualLines = build(words).map((entry) => entry.text);
      expect(actualLines).toEqual(lines);
      expect(actualLines.join("")).toBe(before + after);
    });

    it.each([false, true])("uses the length limit for brackets with noLimits=%s", (noLimits) => {
      const text = "「すごい！本当に？」";
      const words = timedPieces([...text], new Map());
      expect(build(words, { noLimits, maxLength: text.length }).map((entry) => entry.text)).toEqual(
        [text],
      );
      expect(
        build(words, { noLimits, maxLength: text.length - 1 }).map((entry) => entry.text),
      ).toEqual(["「すごい！", "本当に？」"]);
    });
  });

  describe("Japanese quote continuations", () => {
    it.each([
      ["まだないの？", "って思いますよね。", 0.02, ["まだないの？って思いますよね。"]],
      ["「すごい！」", "という声がした。", 0.02, ["「すごい！」という声がした。"]],
      [
        "今日で終わりです。",
        "ということで帰ります。",
        0.02,
        ["今日で終わりです。", "ということで帰ります。"],
      ],
      ["まだないの？", "って思いますよね。", 1, ["まだないの？", "って思いますよね。"]],
    ])("segments %s followed by %s with a %s second gap", (before, after, gap, lines) => {
      const words = timedPieces([...before, ...after], new Map([[before.length, gap]]));
      expect(build(words).map((entry) => entry.text)).toEqual(lines);
    });

    it("favors another phrase boundary over the longest gap before a quote continuation", () => {
      const before = "駅前のお店で新しい商品は売っていないの？";
      const after = "って聞いたら店員が別の商品を案内した。";
      const words = timedPieces([...before, ...after], new Map([[before.length, 0.2]]));
      expect(build(words).map((entry) => entry.text)).toEqual([
        "駅前のお店で新しい商品は売っていないの？って",
        "聞いたら店員が別の商品を案内した。",
      ]);
    });
  });

  describe("Japanese comma pauses", () => {
    it.each([
      [[..."私の答え、", "次をどうぞ。"], 0.8, ["私の答え、", "次をどうぞ。"]],
      [["私の答え、", "次をどうぞ。"], 0.79, ["私の答え、次をどうぞ。"]],
      [["例えば、", "こうします。"], 0.9, ["例えば、こうします。"]],
      [["苹果香蕉、", "还有葡萄。"], 0.9, ["苹果香蕉、还有葡萄。"]],
      [["For today,", "bring an umbrella."], 0.9, ["For today, bring an umbrella."]],
      [["「私の答え、」", "次をどうぞ。"], 0.8, ["「私の答え、」", "次をどうぞ。"]],
      [["私の答え", "次をどうぞ。"], 0.9, ["私の答え次をどうぞ。"]],
      [["私の答え，", "次をどうぞ。"], 0.9, ["私の答え，次をどうぞ。"]],
    ])("segments %j with a %s second gap", (pieces, gap, lines) => {
      const words = timedPieces(pieces, new Map([[pieces.length - 1, gap]]));
      expect(build(words).map((entry) => entry.text)).toEqual(lines);
    });
  });

  describe("rule examples", () => {
    it.each<{ name: string; chunks: WordChunk[]; expected: Expected[] }>([
      {
        name: "1: cuts at a gap of 1.0s or more; extends by 1.0s; no extension for the last",
        chunks: [
          chunk([
            w(0, 0.3, "今日"),
            w(0.3, 0.5, "は"),
            w(0.5, 0.9, "晴れ"),
            w(2.1, 2.4, "明日"),
            w(2.4, 2.7, "も"),
          ]),
        ],
        expected: [
          [0, 1.9, "今日は晴れ"],
          [2.1, 2.7, "明日も"],
        ],
      },
      {
        name: "2: does not cut at a 0.6s gap",
        chunks: [chunk([w(0, 0.4, "ええと"), w(1.0, 1.3, "それで"), w(1.3, 1.6, "いい")])],
        expected: [[0, 1.6, "ええとそれでいい"]],
      },
      {
        name: "3: cuts at a sentence end even with a short gap; zero-length punctuation; min display 0.5s for the last",
        chunks: [
          chunk([w(0.2, 0.5, "はい"), w(0.5, 0.5, "。"), w(0.8, 1.1, "了解"), w(1.1, 1.1, "。")]),
        ],
        expected: [
          [0.2, 0.8, "はい。"],
          [0.8, 1.3, "了解。"],
        ],
      },
      {
        name: "4: punctuation keeps the end; opening bracket goes to the next word; min display 0.5s",
        chunks: [
          chunk([
            w(0, 0.45, "行く"),
            w(0.5, 0.58, "。"),
            w(3.0, 3.1, "「"),
            w(3.1, 3.4, "待って"),
            w(3.45, 3.5, "」"),
          ]),
        ],
        expected: [
          [0, 0.5, "行く。"],
          [3.1, 3.6, "「待って」"],
        ],
      },
      {
        name: "5: extension by room (>=2.0s none, 1.5s -> 1.0s, 0.4s -> filled)",
        chunks: [
          chunk([w(0, 1.0, "Yes."), w(3.5, 4.0, "No."), w(5.5, 6.0, "Wait."), w(6.4, 7.0, "Go.")]),
        ],
        expected: [
          [0, 1.0, "Yes."],
          [3.5, 5.0, "No."],
          [5.5, 6.4, "Wait."],
          [6.4, 7.0, "Go."],
        ],
      },
      {
        name: "6: splits an over-long group after a comma-like mark",
        chunks: [chunk([...kanaWords(15, 0), w(1.5, 1.5, "、"), ...kanaWords(21, 1.5)])],
        expected: [
          [0, 1.5, `${KANA.repeat(2).slice(0, 15)}、`],
          [1.5, 3.6, KANA.repeat(2).slice(0, 21)],
        ],
      },
      {
        name: "7: splits an over-long group at the widest gap in the middle half (Latin)",
        chunks: [chunk([...latinWords(1, 10, 0), ...latinWords(11, 6, 5.3)])],
        expected: [
          [0, 5.3, Array.from({ length: 10 }, (_, i) => `w${i + 1}`).join(" ")],
          [5.3, 8.3, Array.from({ length: 6 }, (_, i) => `w${i + 11}`).join(" ")],
        ],
      },
      {
        name: "8: clamps a word longer than 1.5s; min display 0.5s for the last",
        chunks: [chunk([w(1.0, 4.0, "ああ"), w(6.0, 6.3, "うん")])],
        expected: [
          [1.0, 2.5, "ああ"],
          [6.0, 6.5, "うん"],
        ],
      },
      {
        name: "9: builds per chunk; extension crosses chunks; chunk boundary always cuts; min display 0.5s for the last",
        chunks: [chunk([w(299.0, 299.5, "そう")]), chunk([w(0.3, 0.6, "だね")], 300)],
        expected: [
          [299.0, 300.3, "そう"],
          [300.3, 300.8, "だね"],
        ],
      },
      {
        name: "10: joins without a space next to CJK, with a space between Latin words",
        chunks: [
          chunk([
            w(0, 0.3, "Hello"),
            w(0.3, 0.5, "世界"),
            w(0.5, 0.7, "API"),
            w(0.7, 0.9, "key"),
            w(0.9, 0.9, "!"),
          ]),
        ],
        expected: [[0, 0.9, "Hello世界API key!"]],
      },
    ])("$name", ({ chunks, expected }) => {
      expect(buildEntriesFromWords(chunks)).toEqual(entries(expected));
    });
  });

  describe("word boundaries when splitting overlong groups", () => {
    it.each([
      ["駅前のお店で野菜と果物の価格を調べて帰ります", "価格"],
      ["今天在车站附近的商店比较商品价格区间", "价格"],
    ])("favors word boundaries over the longest gap in %s", (phrase, word) => {
      const text = phrase.repeat(2);
      const gapAt = text.indexOf(word) + 1;
      const segments = new Intl.Segmenter("ja", { granularity: "word" }).segment(text);
      expect(segments.containing(gapAt)?.segment).toBe(word);
      expect(segments.containing(phrase.length)?.index).toBe(phrase.length);
      const words = timedPieces([...text], new Map([[gapAt, 0.12]]));
      expect(build(words).map((entry) => entry.text)).toEqual([phrase, phrase]);
    });

    it("still uses the longest gap when there is no word boundary in the middle", () => {
      const words = timedPieces([..."コンピューター"], new Map([[4, 0.12]]));
      expect(build(words, { maxLength: 5 }).map((entry) => entry.text)).toEqual([
        "コンピュ",
        "ーター",
      ]);
    });

    it("favors a phrase boundary over the longest gap before a particle", () => {
      const text = "駅前のお店で新しい商品の価格帯と品質を詳しく調べてから注文を決めます";
      const gapAt = text.indexOf("帯と") + 1;
      const segments = new Intl.Segmenter("ja", { granularity: "word" }).segment(text);
      expect(text.length).toBeGreaterThan(32);
      expect(segments.containing(gapAt)?.index).toBe(gapAt);
      const words = timedPieces([...text], new Map([[gapAt, 0.12]]));
      expect(build(words).map((entry) => entry.text)).toEqual([
        "駅前のお店で新しい商品の価格帯と",
        "品質を詳しく調べてから注文を決めます",
      ]);
    });

    it("favors a word boundary when there is no phrase boundary in the middle", () => {
      const words = timedPieces(
        [..."価格帯品質性能です"],
        new Map([
          [4, 0.12],
          [5, 0.06],
        ]),
      );
      expect(build(words, { maxLength: 6 }).map((entry) => entry.text)).toEqual([
        "価格帯品質",
        "性能です",
      ]);
    });

    it("aligns word boundaries with multi-character pieces and adjacent Latin text", () => {
      const words = timedPieces(
        ["駅前", "で", "AI", "画像", "の", "価", "格", "を", "調べる"],
        new Map([
          [3, 0.06],
          [6, 0.12],
        ]),
      );
      expect(build(words, { maxLength: 10 }).map((entry) => entry.text)).toEqual([
        "駅前でAI画像の",
        "価格を調べる",
      ]);
    });
  });

  describe("boundaries and edges", () => {
    it.each([
      { name: "exactly 2.0s", gapStart: 2.5, expectedEnd: 0.5 },
      { name: "1.999s", gapStart: 2.499, expectedEnd: 1.5 },
    ])("extension room of $name", ({ gapStart, expectedEnd }) => {
      const result = build([w(0, 0.5, "あ"), w(gapStart, gapStart + 0.5, "い")]);
      expect(result[0]?.endTime).toBe(formatSrtTime(expectedEnd));
    });

    it("does not extend across overlapping chunks and keeps start order", () => {
      const result = buildEntriesFromWords([
        chunk([w(299.5, 300.5, "あ")]),
        chunk([w(0.2, 0.5, "い")], 300),
      ]);
      expect(result.map((e) => e.endTime)).toEqual(["00:05:00,500", "00:05:00,700"]);
      expect(result.map((e) => e.startTime)).toEqual(["00:04:59,500", "00:05:00,200"]);
    });

    it("cuts at a gap of exactly 1.0s but not at 0.999s", () => {
      expect(build([w(0, 0.5, "あ"), w(1.5, 2.0, "い")])).toHaveLength(2);
      expect(build([w(0, 0.5, "あ"), w(1.499, 2.0, "い")])).toHaveLength(1);
    });

    it.each([
      { duration: 1.499, expectedEnd: "00:00:01,499" },
      { duration: 1.5, expectedEnd: "00:00:01,500" },
      { duration: 1.501, expectedEnd: "00:00:01,500" },
    ])("word duration $duration", ({ duration, expectedEnd }) => {
      expect(build([w(0, duration, "あ")])[0]?.endTime).toBe(expectedEnd);
    });

    it("is not confused by floating point error in the gap (2.3 - 0.3)", () => {
      const result = build([w(0, 0.3, "あ"), w(2.3, 2.5, "い")]);
      expect(result[0]?.endTime).toBe(formatSrtTime(0.5));
    });

    it("rounds seconds to whole milliseconds before comparing (1.005 * 1000 is 1004.999...)", () => {
      expect(build([w(0, 0.005, "あ"), w(1.005, 1.5, "い")])).toHaveLength(2);
    });

    it("never splits a single word, even when over the limits", () => {
      expect(build([w(0, 1, "あ".repeat(40))])).toHaveLength(1);
      expect(build([w(0, 1.5, "あ")], { maxDuration: 1 })).toHaveLength(1);
    });

    it("splits even when no boundary is in the middle half", () => {
      const result = build([w(0, 0.1, "あ"), w(0.1, 0.5, "い".repeat(40))]);
      expect(result.map((e) => e.text)).toEqual(["あ", "い".repeat(40)]);
    });

    it("drops empty words and sets end to start when end < start", () => {
      const result = build([w(0, 0.5, "  "), w(0.5, 0.6, ""), w(1, 0.5, " あ ")]);
      expect(result).toEqual(entries([[1, 1.5, "あ"]]));
    });

    it("returns nothing for punctuation-only, empty words and empty chunks", () => {
      expect(build([w(0, 0.1, "。"), w(0.1, 0.2, "「")])).toEqual([]);
      expect(build([])).toEqual([]);
      expect(buildEntriesFromWords([])).toEqual([]);
    });

    it("attaches leading punctuation to the next word", () => {
      expect(build([w(0, 0, "。"), w(0.1, 0.2, "あ")])[0]?.text).toBe("。あ");
    });

    it("numbers ids from 1 across chunks", () => {
      const result = buildEntriesFromWords([
        chunk([w(0, 0.5, "あ"), w(3, 3.5, "い")]),
        chunk([w(0, 0.5, "う")], 10),
      ]);
      expect(result.map((e) => e.id)).toEqual([1, 2, 3]);
    });
  });

  describe("options", () => {
    it("uses maxLength and maxDuration when given", () => {
      expect(build(kanaWords(12, 0))).toHaveLength(1);
      expect(build(kanaWords(12, 0), { maxLength: 10 })).toHaveLength(2);
      expect(build(kanaWords(8, 0, 0.5))).toHaveLength(1);
      expect(build(kanaWords(8, 0, 0.5), { maxDuration: 3 })).toHaveLength(2);
    });

    it("treats non-positive limits as defaults", () => {
      expect(build(kanaWords(12, 0), { maxLength: 0, maxDuration: 0 })).toHaveLength(1);
      expect(build(kanaWords(40, 0), { maxLength: 0 })).toHaveLength(2);
    });

    it("noLimits skips the limits but still cuts and extends", () => {
      const words = [...kanaWords(15, 0), w(1.5, 1.5, "、"), ...kanaWords(21, 1.5)];
      expect(build(words, { noLimits: true })).toHaveLength(1);

      const cut = build([...words, ...kanaWords(2, 5.0)], { noLimits: true });
      expect(cut).toHaveLength(2);
      expect(cut[0]?.endTime).toBe(formatSrtTime(4.6));
    });
  });

  describe("minimum display duration (step 8)", () => {
    it("extends a zero-length single-word subtitle followed by a >=2s gap to 0.5s", () => {
      const result = build([w(1.0, 1.0, "あい"), w(1.0, 1.0, "。"), w(4.0, 4.8, "うえ")]);
      expect(result).toEqual(
        entries([
          [1.0, 1.5, "あい。"],
          [4.0, 4.8, "うえ"],
        ]),
      );
    });

    it("extends the last subtitle to 0.5s when its duration is zero", () => {
      const result = build([w(0, 0, "あ")]);
      expect(result).toEqual(entries([[0, 0.5, "あ"]]));
    });

    it("does not exceed the start of the next subtitle", () => {
      const result = build([w(0, 0.1, "あ。"), w(0.3, 1.0, "い")]);
      expect(result).toEqual(
        entries([
          [0, 0.3, "あ。"],
          [0.3, 1.0, "い"],
        ]),
      );
    });

    it("applies step 7 (extension) before step 8 (min display)", () => {
      const result = build([w(0, 0.1, "あ"), w(2.3, 2.9, "い")]);
      expect(result).toEqual(
        entries([
          [0, 0.5, "あ"],
          [2.3, 2.9, "い"],
        ]),
      );
    });

    it("does not shorten overlapping subtitles", () => {
      const result = buildEntriesFromWords([
        chunk([w(299.8, 300.0, "あ")]),
        chunk([w(0, 0.6, "い")], 299.9),
      ]);
      expect(result.map((e) => e.startTime)).toEqual(["00:04:59,800", "00:04:59,900"]);
      expect(result.map((e) => e.endTime)).toEqual(["00:05:00,000", "00:05:00,500"]);
    });

    it.each([
      { name: "exactly 0.5s", duration: 0.5, expectedEnd: 0.5 },
      { name: "0.499s", duration: 0.499, expectedEnd: 0.5 },
    ])("boundary of $name duration", ({ duration, expectedEnd }) => {
      const result = build([w(0, duration, "あ"), w(3.0, 3.6, "い")]);
      expect(result[0]?.endTime).toBe(formatSrtTime(expectedEnd));
    });

    it("applies minimum display duration even with noLimits: true", () => {
      const result = build([w(1.0, 1.0, "あい"), w(1.0, 1.0, "。"), w(4.0, 4.8, "うえ")], {
        noLimits: true,
      });
      expect(result[0]?.startTime).toBe(formatSrtTime(1.0));
      expect(result[0]?.endTime).toBe(formatSrtTime(1.5));
    });
  });
});
