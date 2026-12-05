export interface SrtEntry {
  speaker?: string | undefined;
  id: number;
  startTime: string;
  endTime: string;
  text: string;
}

export const DEFAULT_MAX_LENGTH_CJK = 32;
export const DEFAULT_MAX_LENGTH_LATIN = 75;
export const DEFAULT_MAX_DURATION_SECONDS = 7;

const CJK_REGEX =
  /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f\uac00-\ud7af]/;

export const PUNCTUATION_ONLY_REGEX = /^[\p{P}\p{S}\s]+$/u;
export const OPENING_BRACKET_ONLY_REGEX = /^[「『（(［[｛{〈《【“‘"']+$/u;
const BRACKET_PAIRS = new Map([
  ["「", "」"],
  ["『", "』"],
  ["（", "）"],
  ["(", ")"],
  ["［", "］"],
  ["[", "]"],
  ["｛", "｝"],
  ["{", "}"],
  ["〈", "〉"],
  ["《", "》"],
  ["【", "】"],
  ["“", "”"],
  ["‘", "’"],
]);

export const KANA_REGEX = /[\u3041-\u3096\u30a1-\u30fa]/;
const CLOSING_BRACKET = /[」』）)］\]｝}〉》】”’]/u.source;
const CLOSING_BRACKET_ONLY_REGEX = new RegExp(`^${CLOSING_BRACKET}+$`, "u");
const QUOTE_END_REGEX = new RegExp(
  `(?:[？！?!]${CLOSING_BRACKET}*|[。．]${CLOSING_BRACKET}+)$`,
  "u",
);
const CJK_SENTENCE_BOUNDARY_REGEX = new RegExp(
  `(?<=[。！？]${CLOSING_BRACKET}*)(?!${CLOSING_BRACKET})`,
  "u",
);
const QUOTE_CONTINUATION_WORDS = new Set([
  "って",
  "と",
  "とか",
  "なんて",
  "みたい",
  "など",
  "という",
  "っていう",
]);
const HIRAGANA_SEGMENT_REGEX = /^[\u3041-\u309fー]+$/;
const PHRASE_JOIN_BLOCKER_REGEX = /[\u3041-\u309f\p{P}\p{S}\s]$/u;

// ICU does not report parts of speech. Treat hiragana segments as attached
// unless they are in this list of words that can start a phrase.
const PHRASE_START_WORDS = new Set(
  `これ それ あれ どれ この その あの どの ここ そこ あそこ どこ
  こう そう ああ どう こんな そんな あんな どんな こちら そちら あちら どちら
  こっち そっち あっち どっち そういう こういう ああいう どういう
  しかし しかも そして それから それで それに ただし つまり または あるいは
  さて すると ところで なお さらに また ただ
  とても すごく すっごく もう まだ まず ずっと ちょっと もっと やっぱり やはり
  たぶん きっと ぜひ ほとんど よく あまり あんまり なかなか かなり ほぼ いつも
  いつ もし たとえば しっかり すっかり はっきり ゆっくり きちんと ちゃんと とにかく
  せっかく やっと ついに まさに うん ええ はい いいえ えっと まあ ほら
  みんな みなさん わたし あなた こと もの ところ とき ため
  むしろ けっこう ぜんぜん ほんと ほんとに すぐ すぐに もちろん たしかに たくさん
  だいたい ちょうど まったく かならず ぜったい なるべく できれば できるだけ いろいろ
  いろんな そろそろ どんどん だんだん ますます もしかして もしかしたら ちなみに ところが
  それでも あと ぜひとも とりあえず さっき いま まだまだ`.split(/\s+/),
);
const ADNOMINAL_WORDS = new Set(
  "この その あの どの こんな そんな あんな どんな こういう そういう ああいう どういう".split(" "),
);

// ICU uses the same CJK word dictionaries regardless of the requested locale.
const wordSegmenter = new Intl.Segmenter("ja", { granularity: "word" });

// A quotation can continue after a question, exclamation, or closing bracket.
// A bare full stop can precede a new sentence starting with ということで.
export function continuesQuotedSentence(before: string, after: string): boolean {
  if (!QUOTE_END_REGEX.test(before.trimEnd())) return false;
  const first = wordSegmenter.segment(after.trimStart()).containing(0);
  return first !== undefined && QUOTE_CONTINUATION_WORDS.has(first.segment);
}

function joinQuoteContinuations(parts: string[]): string[] {
  const joined: string[] = [];
  for (const part of parts) {
    const last = joined.length - 1;
    const previous = joined[last];
    if (previous !== undefined && continuesQuotedSentence(previous, part)) {
      joined[last] = previous + part;
    } else {
      joined.push(part);
    }
  }
  return joined;
}

/** Finds paired brackets that fit within maxLength, using UTF-16 offsets. */
export function findBracketSpans(
  text: string,
  maxLength: number,
): Array<[start: number, end: number]> {
  const stack: { start: number; closing: string }[] = [];
  const spans: Array<[start: number, end: number]> = [];
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index);
    const closing = BRACKET_PAIRS.get(char);
    if (closing !== undefined) {
      stack.push({ start: index, closing });
    } else if (CLOSING_BRACKET_ONLY_REGEX.test(char)) {
      const match = stack.findLastIndex((bracket) => bracket.closing === char);
      const opening = stack[match];
      if (opening !== undefined) {
        stack.length = match;
        const end = index + 1;
        if (end - opening.start <= maxLength) spans.push([opening.start, end]);
      }
    }
  }
  return spans;
}

function groupPartsInBrackets(parts: string[], maxLength: number): string[][] {
  const spans = findBracketSpans(parts.join(""), maxLength);
  const groups: string[][] = [];
  let offset = 0;
  for (const part of parts) {
    const previousGroup = groups.at(-1);
    if (previousGroup && spans.some(([start, end]) => start < offset && offset < end)) {
      previousGroup.push(part);
    } else {
      groups.push([part]);
    }
    offset += part.length;
  }
  return groups;
}

/**
 * Splits text into word segments (Intl.Segmenter, including spaces and punctuation).
 * Joining the segments gives back the text.
 */
export function splitIntoWordSegments(text: string): string[] {
  return Array.from(wordSegmenter.segment(text), ({ segment }) => segment);
}

/** Groups ICU word segments into Japanese phrases without dropping any text. */
export function splitIntoPhraseSegments(text: string): string[] {
  const segments = splitIntoWordSegments(text);
  if (!KANA_REGEX.test(text)) return segments;

  const phrases: string[] = [];
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index];
    if (segment === undefined) break;
    const last = phrases.length - 1;
    const previous = phrases[last];
    const hasPreviousPhrase = previous !== undefined && !PUNCTUATION_ONLY_REGEX.test(previous);

    if (PUNCTUATION_ONLY_REGEX.test(segment)) {
      if (hasPreviousPhrase && CLOSING_BRACKET_ONLY_REGEX.test(segment)) {
        let end = index + 1;
        let following = segments[end];
        while (following !== undefined && CLOSING_BRACKET_ONLY_REGEX.test(following)) {
          following = segments[++end];
        }
        if (
          following !== undefined &&
          HIRAGANA_SEGMENT_REGEX.test(following) &&
          !PHRASE_START_WORDS.has(following)
        ) {
          phrases[last] = previous + segments.slice(index, end + 1).join("");
          index = end;
          continue;
        }
      }
      phrases.push(segment);
      continue;
    }

    // ICU returns adnominals as separate words, so keep them in the same phrase as the next word.
    const followsAdnominal = previous !== undefined && ADNOMINAL_WORDS.has(previous);
    const next = segments[index + 1];
    if (
      (segment === "お" || segment === "ご") &&
      next !== undefined &&
      !PUNCTUATION_ONLY_REGEX.test(next) &&
      !HIRAGANA_SEGMENT_REGEX.test(next)
    ) {
      if (followsAdnominal) phrases[last] = previous + segment + next;
      else phrases.push(segment + next);
      index++;
    } else if (
      hasPreviousPhrase &&
      (followsAdnominal ||
        (!PHRASE_START_WORDS.has(segment) &&
          (HIRAGANA_SEGMENT_REGEX.test(segment) || !PHRASE_JOIN_BLOCKER_REGEX.test(previous))))
    ) {
      phrases[last] = previous + segment;
    } else {
      phrases.push(segment);
    }
  }
  return phrases;
}

/**
 * Checks if a string contains CJK (Japanese, Chinese, Korean) characters.
 */
export function isCjkText(text: string): boolean {
  return CJK_REGEX.test(text);
}

/**
 * Parses an SRT timestamp ("00:01:02,500" or "00:01:02.500") into total milliseconds.
 */
export function parseSrtTime(timeStr: string): number {
  const match = timeStr.trim().match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!match) return 0;
  const hours = Number.parseInt(match[1] ?? "0", 10);
  const minutes = Number.parseInt(match[2] ?? "0", 10);
  const seconds = Number.parseInt(match[3] ?? "0", 10);
  const ms = Number.parseInt(match[4] ?? "0", 10);
  return hours * 3_600_000 + minutes * 60_000 + seconds * 1000 + ms;
}

/**
 * Formats milliseconds (e.g. 62500) into SRT timestamp format ("00:01:02,500").
 */
export function formatSrtTimeMs(totalMs: number): string {
  const clampedMs = Math.max(0, Math.round(totalMs));
  const hours = Math.floor(clampedMs / 3_600_000);
  const minutes = Math.floor((clampedMs % 3_600_000) / 60_000);
  const seconds = Math.floor((clampedMs % 60_000) / 1_000);
  const milliseconds = clampedMs % 1_000;

  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  const ms = String(milliseconds).padStart(3, "0");

  return `${hh}:${mm}:${ss},${ms}`;
}

/**
 * Formats seconds (e.g. 62.5) into SRT timestamp format ("00:01:02,500").
 */
export function formatSrtTime(totalSeconds: number): string {
  return formatSrtTimeMs(totalSeconds * 1000);
}

/**
 * Parses an SRT formatted string into structured SrtEntry objects.
 */
export function parseSrt(srtText: string): SrtEntry[] {
  const entries: SrtEntry[] = [];
  const normalized = srtText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized.trim().split(/\n\n+/);

  for (const block of blocks) {
    const lines = block.trim().split("\n");
    if (lines.length < 2) continue;

    const line0 = lines[0];
    if (!line0) continue;

    // Check if first line is ID (number)
    const idMatch = line0.trim().match(/^(\d+)$/);
    if (!idMatch) continue;

    const rawId = idMatch[1];
    if (!rawId) continue;

    const id = Number.parseInt(rawId, 10);
    const timeLineIndex = 1;
    const timeLine = lines[timeLineIndex];
    if (!timeLine) continue;

    const timeMatch = timeLine.match(
      /^(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})/,
    );

    if (!timeMatch) continue;

    const rawStart = timeMatch[1];
    const rawEnd = timeMatch[2];
    if (!rawStart || !rawEnd) continue;

    const startTime = rawStart.replace(".", ",");
    const endTime = rawEnd.replace(".", ",");
    const text = lines
      .slice(timeLineIndex + 1)
      .join("\n")
      .trim();

    entries.push({ id, startTime, endTime, text });
  }

  return entries;
}

/**
 * Converts structured SrtEntry objects back into an SRT formatted string.
 */
export function stringifySrt(entries: SrtEntry[]): string {
  return `${entries
    .map((entry, index) => {
      const id = entry.id || index + 1;
      return `${id}\n${entry.startTime} --> ${entry.endTime}\n${entry.text}`;
    })
    .join("\n\n")}\n`;
}

export type BilingualOrder = "original-first" | "target-first";

export interface MergeBilingualOptions {
  order?: BilingualOrder;
  separator?: string;
}

/**
 * Merges original and translated SrtEntry arrays into a single bilingual SrtEntry array.
 * Default order: original-first (original on top, translation below).
 */
export function mergeBilingualEntries(
  originalEntries: SrtEntry[],
  translatedEntries: SrtEntry[],
  options?: MergeBilingualOptions,
): SrtEntry[] {
  const order = options?.order ?? "original-first";
  const separator = options?.separator ?? "\n";

  const transMap = new Map<number, SrtEntry>();
  for (const trans of translatedEntries) {
    transMap.set(trans.id, trans);
  }

  return originalEntries.map((orig, index) => {
    const trans = transMap.get(orig.id) ?? translatedEntries[index];
    const origText = orig.text.trim();
    const transText = trans?.text.trim() ?? "";

    let text: string;
    if (!transText) {
      text = origText;
    } else if (!origText) {
      text = transText;
    } else if (origText === transText) {
      text = origText;
    } else if (order === "target-first") {
      text = `${transText}${separator}${origText}`;
    } else {
      text = `${origText}${separator}${transText}`;
    }

    return {
      id: orig.id || index + 1,
      startTime: orig.startTime,
      endTime: orig.endTime,
      text,
    };
  });
}

export interface ReflowOptions {
  maxLength?: number | undefined;
  maxDuration?: number | undefined; // in seconds
  noReflow?: boolean | undefined;
}

/** Attaches punctuation and spaces to adjacent CJK segments. */
function cjkWordUnits(segments: string[]): string[] {
  const units: string[] = [];
  let pendingPrefix = "";
  for (const segment of segments) {
    const last = units.length - 1;
    if (!PUNCTUATION_ONLY_REGEX.test(segment)) {
      units.push(pendingPrefix + segment);
      pendingPrefix = "";
    } else if (last >= 0 && !pendingPrefix && !OPENING_BRACKET_ONLY_REGEX.test(segment)) {
      units[last] += segment;
    } else {
      pendingPrefix += segment;
    }
  }
  if (pendingPrefix) {
    const last = units.length - 1;
    if (last >= 0) units[last] += pendingPrefix;
    else units.push(pendingPrefix);
  }
  return units;
}

/**
 * Splits a clause into words or character chunks when words exceed maxLength.
 */
function splitClauseIntoWords(clause: string, maxLength: number, isCjk: boolean): string[] {
  const trimmed = clause.trim();
  if (trimmed.length <= maxLength) return [trimmed];

  const phraseUnits = isCjk ? cjkWordUnits(splitIntoPhraseSegments(trimmed)) : [];
  const hasKana = isCjk && KANA_REGEX.test(trimmed);
  const units = hasKana
    ? groupPartsInBrackets(phraseUnits, maxLength).flatMap((group) => {
        const joined = group.join("");
        return joined.trimEnd().length <= maxLength ? [joined] : group;
      })
    : phraseUnits;
  const words = !isCjk
    ? trimmed.split(/\s+/).filter(Boolean)
    : hasKana
      ? joinQuoteContinuations(units).flatMap((unit) =>
          unit.trimEnd().length > maxLength
            ? joinQuoteContinuations(cjkWordUnits(splitIntoWordSegments(unit)))
            : [unit],
        )
      : units;
  if (!isCjk && words.length <= 1) {
    // Unbroken token exceeding maxLength
    const chunks: string[] = [];
    let remaining = trimmed;
    while (remaining.length > maxLength) {
      chunks.push(remaining.slice(0, maxLength));
      remaining = remaining.slice(maxLength);
    }
    if (remaining) {
      chunks.push(remaining);
    }
    return chunks;
  }

  const packedWords: string[] = [];
  let current = "";
  const separator = isCjk ? "" : " ";

  for (const word of words) {
    if (word.trimEnd().length > maxLength) {
      if (current) {
        packedWords.push(current.trim());
        current = "";
      }
      let remaining = word;
      while (remaining.trimEnd().length > maxLength) {
        packedWords.push(remaining.slice(0, maxLength).trimEnd());
        remaining = remaining.slice(maxLength).trimStart();
      }
      if (remaining) {
        current = remaining;
      }
      continue;
    }

    if (!current) {
      current = word;
    } else {
      const candidate = `${current}${separator}${word}`;
      if (candidate.trimEnd().length <= maxLength) {
        current = candidate;
      } else {
        packedWords.push(current.trim());
        current = word;
      }
    }
  }

  if (current) {
    packedWords.push(current.trim());
  }

  return packedWords;
}

/**
 * Splits a sentence into clauses (Level 2 boundaries) and packs them.
 */
function splitSentenceIntoClauses(sentence: string, maxLength: number, isCjk: boolean): string[] {
  const trimmed = sentence.trim();
  if (trimmed.length <= maxLength) return [trimmed];

  const clauseRegex = isCjk ? /(?<=[、・；：])/ : /(?<=[,;:])\s+|(?<=\s[-—]{1,2}\s)/;

  const clauses = trimmed.split(clauseRegex);
  const groupedClauses =
    isCjk && KANA_REGEX.test(trimmed)
      ? groupPartsInBrackets(clauses, maxLength).map((group) => group.join(""))
      : clauses;
  const rawClauses = groupedClauses.map((c) => c.trim()).filter(Boolean);
  if (rawClauses.length <= 1) {
    return splitClauseIntoWords(trimmed, maxLength, isCjk);
  }

  const packedClauses: string[] = [];
  let current = "";

  for (const clause of rawClauses) {
    if (clause.length > maxLength) {
      if (current) {
        packedClauses.push(current);
        current = "";
      }
      packedClauses.push(...splitClauseIntoWords(clause, maxLength, isCjk));
      continue;
    }

    if (!current) {
      current = clause;
    } else {
      const separator = isCjk || current.endsWith("-") || current.endsWith("—") ? "" : " ";
      const candidate = `${current}${separator}${clause}`;
      if (candidate.length <= maxLength) {
        current = candidate;
      } else {
        packedClauses.push(current);
        current = clause;
      }
    }
  }

  if (current) {
    packedClauses.push(current);
  }

  return packedClauses;
}

/**
 * Splits input text into sentences (Level 1 boundaries) and packs them.
 */
function splitTextIntoSentences(text: string, maxLength: number, isCjk: boolean): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const sentenceChunks: string[] = [];

  for (const line of lines) {
    if (line.length <= maxLength) {
      sentenceChunks.push(line);
      continue;
    }

    const hasKana = isCjk && KANA_REGEX.test(line);
    const sentenceRegex = isCjk
      ? CJK_SENTENCE_BOUNDARY_REGEX
      : /(?<=[.!?])\s+(?=[A-Z0-9"'\p{Lu}])/u;
    const sentences = line.split(sentenceRegex);
    const groupedSentences = hasKana
      ? groupPartsInBrackets(sentences, maxLength).map((group) => group.join(""))
      : sentences;
    const rawSentences = (hasKana ? joinQuoteContinuations(groupedSentences) : sentences)
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawSentences.length <= 1) {
      sentenceChunks.push(...splitSentenceIntoClauses(line, maxLength, isCjk));
      continue;
    }

    let current = "";
    for (const sentence of rawSentences) {
      if (sentence.length > maxLength) {
        if (current) {
          sentenceChunks.push(current);
          current = "";
        }
        sentenceChunks.push(...splitSentenceIntoClauses(sentence, maxLength, isCjk));
        continue;
      }

      if (!current) {
        current = sentence;
      } else {
        const separator = isCjk ? "" : " ";
        const candidate = `${current}${separator}${sentence}`;
        if (candidate.length <= maxLength) {
          current = candidate;
        } else {
          sentenceChunks.push(current);
          current = sentence;
        }
      }
    }

    if (current) {
      sentenceChunks.push(current);
    }
  }

  return sentenceChunks;
}

/**
 * Splits text into candidate chunks based on maxLength and duration constraints.
 */
export function splitTextIntoChunks(
  text: string,
  maxLength: number,
  maxDurationMs: number,
  durationMs: number,
  isCjk: boolean,
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const targetChunksCount = Math.max(
    1,
    Math.ceil(trimmed.length / maxLength),
    durationMs > 0 && maxDurationMs > 0 ? Math.ceil(durationMs / maxDurationMs) : 1,
  );

  if (targetChunksCount === 1 && trimmed.length <= maxLength) {
    return [trimmed];
  }

  // Calculate target length per chunk allowing small padding
  const effectiveMaxLength =
    targetChunksCount > 1
      ? Math.min(
          maxLength,
          Math.max(10, Math.ceil(trimmed.length / targetChunksCount) + Math.ceil(maxLength * 0.15)),
        )
      : maxLength;

  const chunks = splitTextIntoSentences(trimmed, effectiveMaxLength, isCjk);
  return chunks.length > 0 ? chunks : [trimmed];
}

/**
 * Distributes original entry duration proportionally to each split chunk.
 */
function allocateChunkTimestamps(
  entry: SrtEntry,
  chunks: string[],
  startMs: number,
  endMs: number,
  durationMs: number,
): SrtEntry[] {
  const weights = chunks.map((chunk) => {
    const trimmed = chunk.trim();
    let bonus = 0;
    if (/[。！？.!?]$/.test(trimmed)) {
      bonus = 3;
    } else if (/[、・；：,;:]$/.test(trimmed)) {
      bonus = 1;
    }
    return Math.max(1, trimmed.length) + bonus;
  });

  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  const splitEntries: SrtEntry[] = [];
  let currentStartMs = startMs;

  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    const chunkText = chunks[i] ?? "";

    let chunkEndMs: number;
    if (isLast) {
      chunkEndMs = endMs;
    } else {
      const chunkDuration = Math.round(durationMs * ((weights[i] ?? 1) / totalWeight));
      const minRemaining = (chunks.length - 1 - i) * 100;
      const maxAllowedEnd = endMs - minRemaining;
      chunkEndMs = Math.min(
        maxAllowedEnd,
        Math.max(currentStartMs + 100, currentStartMs + chunkDuration),
      );
    }

    splitEntries.push({
      id: entry.id,
      startTime: formatSrtTimeMs(currentStartMs),
      endTime: formatSrtTimeMs(chunkEndMs),
      text: chunkText,
    });

    currentStartMs = chunkEndMs;
  }

  return splitEntries;
}

/**
 * Reflows an array of SrtEntry objects, intelligently splitting long segments
 * by natural boundaries (sentences, clauses, words) and distributing timestamps proportionally.
 */
export function reflowSrtEntries(entries: SrtEntry[], options?: ReflowOptions): SrtEntry[] {
  if (options?.noReflow || entries.length === 0) {
    return [...entries];
  }

  const defaultMaxDuration = DEFAULT_MAX_DURATION_SECONDS;
  const maxDurationSec =
    options?.maxDuration !== undefined && options.maxDuration > 0
      ? options.maxDuration
      : defaultMaxDuration;
  const maxDurationMs = maxDurationSec * 1000;

  const result: SrtEntry[] = [];

  for (const entry of entries) {
    const text = entry.text.trim();
    if (!text) {
      result.push(entry);
      continue;
    }

    const isCjk = isCjkText(text);
    const defaultMaxLength = isCjk ? DEFAULT_MAX_LENGTH_CJK : DEFAULT_MAX_LENGTH_LATIN;
    const maxLength =
      options?.maxLength !== undefined && options.maxLength > 0
        ? options.maxLength
        : defaultMaxLength;

    const startMs = parseSrtTime(entry.startTime);
    const endMs = parseSrtTime(entry.endTime);
    const durationMs = Math.max(0, endMs - startMs);

    if (text.length <= maxLength && durationMs <= maxDurationMs) {
      result.push(entry);
      continue;
    }

    // If duration is too short (< 1.2s) and within maxLength, do not split
    if (durationMs < 1200 && text.length <= maxLength) {
      result.push(entry);
      continue;
    }

    const chunks = splitTextIntoChunks(text, maxLength, maxDurationMs, durationMs, isCjk);
    if (chunks.length <= 1) {
      result.push(entry);
      continue;
    }

    const splitEntries = allocateChunkTimestamps(entry, chunks, startMs, endMs, durationMs);
    result.push(...splitEntries);
  }

  return result.map((e, index) => ({
    ...e,
    id: index + 1,
  }));
}
