import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  computeGlossaryHash,
  extractKeyterms,
  extractWhisperPromptHints,
  formatGlossaryPrompt,
  parseGlossary,
  parseInlineGlossary,
  parseJsonGlossary,
} from "./glossary.js";

describe("glossary.ts", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vsub-glossary-test-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  describe("extractKeyterms", () => {
    it("reads JSON files using the same source keys as recognition hints", () => {
      const file = path.join(tempDir, "keyterms.json");
      fs.writeFileSync(file, JSON.stringify({ 用語A: "訳A", 用語B: "訳B" }));
      expect(extractKeyterms(file, "ja")).toEqual({
        terms: ["用語A", "用語B"],
        total: 2,
        skipped: 0,
      });
    });

    it("uses trimmed unique source terms from JSON and inline glossaries in order", () => {
      expect(extractKeyterms('{" 用語A ":"訳A","用語A":"訳B"," ":"空","用語B":"訳C"}')).toEqual({
        terms: ["用語A", "用語B"],
        total: 2,
        skipped: 0,
      });
      expect(extractKeyterms("Antigravity=アンチグラビティ, vsub=ブイサブ").terms).toEqual([
        "Antigravity",
        "vsub",
      ]);
      expect(extractKeyterms("")).toEqual({ terms: [], total: 0, skipped: 0 });
    });

    it("enforces code point, word, forbidden character, and 100-term limits", () => {
      const valid = ["😀".repeat(50), "one two three four five", "日本語の用語A"];
      const invalid = [
        "😀".repeat(51),
        "one two three four five six",
        ...Array.from("<>{}[]\\", (ch) => `bad${ch}term`),
      ];
      const rest = Array.from({ length: 101 }, (_, i) => `term${i}`);
      const glossary = Object.fromEntries(
        [...valid, ...invalid, ...rest].map((term) => [term, "訳"]),
      );
      expect(extractKeyterms(JSON.stringify(glossary))).toEqual({
        terms: [...valid, ...rest].slice(0, 100),
        total: 113,
        skipped: 13,
      });
    });

    it("returns empty terms and counts all skipped when every term is invalid", () => {
      expect(extractKeyterms("bad<term=訳A, bad>term=訳B")).toEqual({
        terms: [],
        total: 2,
        skipped: 2,
      });
    });
  });

  describe("parseInlineGlossary", () => {
    it("should return empty object for empty or whitespace string", () => {
      expect(parseInlineGlossary("")).toEqual({});
      expect(parseInlineGlossary("   ")).toEqual({});
    });

    it("should parse comma-separated key=value pairs", () => {
      const input =
        "Antigravity=アンチグラビティ, vsub=ブイサブ, Agentic AI = エージェンティックAI";
      expect(parseInlineGlossary(input)).toEqual({
        Antigravity: "アンチグラビティ",
        vsub: "ブイサブ",
        "Agentic AI": "エージェンティックAI",
      });
    });

    it("should parse colon-separated key: value pairs with newlines", () => {
      const input = "Antigravity: アンチグラビティ\nvsub: ブイサブ";
      expect(parseInlineGlossary(input)).toEqual({
        Antigravity: "アンチグラビティ",
        vsub: "ブイサブ",
      });
    });

    it("should ignore malformed tokens without separators", () => {
      const input = "Antigravity=アンチグラビティ, invalidEntry, vsub=ブイサブ";
      expect(parseInlineGlossary(input)).toEqual({
        Antigravity: "アンチグラビティ",
        vsub: "ブイサブ",
      });
    });
  });

  describe("parseJsonGlossary", () => {
    it("should parse flat dictionary schema", () => {
      const json = {
        Antigravity: "アンチグラビティ",
        vsub: "ブイサブ",
      };
      expect(parseJsonGlossary(json)).toEqual({
        Antigravity: "アンチグラビティ",
        vsub: "ブイサブ",
      });
    });

    it("should parse language-keyed schema for matching target language", () => {
      const json = {
        ja: {
          Antigravity: "アンチグラビティ",
          AI: "人工知能",
        },
        zh: {
          Antigravity: "反重力",
          AI: "人工智能",
        },
      };
      expect(parseJsonGlossary(json, "ja")).toEqual({
        Antigravity: "アンチグラビティ",
        AI: "人工知能",
      });
      expect(parseJsonGlossary(json, "ja-JP")).toEqual({
        Antigravity: "アンチグラビティ",
        AI: "人工知能",
      });
      expect(parseJsonGlossary(json, "zh")).toEqual({
        Antigravity: "反重力",
        AI: "人工智能",
      });
      expect(parseJsonGlossary(json, "fr")).toEqual({});
    });

    it("should parse term-keyed multi-language schema", () => {
      const json = {
        Antigravity: {
          ja: "アンチグラビティ",
          zh: "反重力",
        },
        Whisper: {
          ja: "ウィスパー",
          zh: "耳语",
        },
      };
      expect(parseJsonGlossary(json, "ja")).toEqual({
        Antigravity: "アンチグラビティ",
        Whisper: "ウィスパー",
      });
      expect(parseJsonGlossary(json, "zh")).toEqual({
        Antigravity: "反重力",
        Whisper: "耳语",
      });
    });
  });

  describe("parseGlossary", () => {
    it("should parse from a JSON file path", () => {
      const jsonFile = path.join(tempDir, "glossary.json");
      fs.writeFileSync(
        jsonFile,
        JSON.stringify({
          TermA: "訳語A",
          TermB: "訳語B",
        }),
        "utf-8",
      );

      expect(parseGlossary(jsonFile)).toEqual({
        TermA: "訳語A",
        TermB: "訳語B",
      });
    });

    it("should fallback to inline parsing if file does not exist", () => {
      const input = "TermA=訳語A, TermB=訳語B";
      expect(parseGlossary(input)).toEqual({
        TermA: "訳語A",
        TermB: "訳語B",
      });
    });

    it.each([undefined, "en", "ja"])("localizes invalid JSON errors in %s", (lang) => {
      const brokenJson = path.join(tempDir, "broken.json");
      fs.writeFileSync(brokenJson, "", "utf-8");

      expect(() => parseGlossary(brokenJson, undefined, lang)).toThrow(
        lang === "ja"
          ? "用語集ファイル（broken.json）を読み込めませんでした: Unexpected end of JSON input"
          : "Failed to parse glossary file (broken.json): Unexpected end of JSON input",
      );
    });
  });

  describe("formatGlossaryPrompt", () => {
    it("should format glossary into bullet rules", () => {
      const glossary = {
        Antigravity: "アンチグラビティ",
        vsub: "ブイサブ",
      };
      const formatted = formatGlossaryPrompt(glossary);
      expect(formatted).toContain('- "Antigravity" -> "アンチグラビティ"');
      expect(formatted).toContain('- "vsub" -> "ブイサブ"');
    });

    it("should return empty string for empty glossary", () => {
      expect(formatGlossaryPrompt({})).toBe("");
    });
  });

  describe("extractWhisperPromptHints", () => {
    it("localizes errors from glossary files", () => {
      const brokenJson = path.join(tempDir, "broken.json");
      fs.writeFileSync(brokenJson, "", "utf-8");
      expect(() => extractWhisperPromptHints(brokenJson, "ja")).toThrow(
        "用語集ファイル（broken.json）を読み込めませんでした: Unexpected end of JSON input",
      );
    });

    it.each(["term", "用語", "😀"])("limits %s hints to a whole-term UTF-8 prefix", (prefix) => {
      const terms = Array.from({ length: 100 }, (_, i) => `${prefix}${i}`);
      const glossary = Object.fromEntries(terms.map((term) => [term, "訳語"]));
      const hints = extractWhisperPromptHints(glossary);
      const count = hints.split(", ").length;
      expect(Buffer.byteLength(hints, "utf8")).toBeLessThanOrEqual(224);
      expect(hints).toBe(terms.slice(0, count).join(", "));
      expect(Buffer.byteLength(`${hints}, ${terms[count]}`, "utf8")).toBeGreaterThan(224);
      expect(extractWhisperPromptHints(terms.map((term) => `${term}=訳語`).join(", "))).toBe(hints);
    });

    it("preserves exactly 224 bytes and stops before the next term", () => {
      const term = "a".repeat(224);
      expect(extractWhisperPromptHints({ [term]: "訳語" })).toBe(term);
      expect(extractWhisperPromptHints({ [term]: "訳語", next: "次" })).toBe(term);
    });

    it("returns empty hints if the first term exceeds the byte limit", () => {
      expect(extractWhisperPromptHints({ ["語".repeat(75)]: "訳語", next: "次" })).toBe("");
    });

    it("should extract comma-separated keys from glossary object", () => {
      const glossary = {
        Antigravity: "アンチグラビティ",
        vsub: "ブイサブ",
        Agentic: "エージェンティック",
      };
      expect(extractWhisperPromptHints(glossary)).toBe("Antigravity, vsub, Agentic");
    });

    it("should extract from inline string", () => {
      expect(extractWhisperPromptHints("Antigravity=アンチグラビティ, vsub=ブイサブ")).toBe(
        "Antigravity, vsub",
      );
    });
  });

  describe("computeGlossaryHash", () => {
    it("should return empty string for empty glossary", () => {
      expect(computeGlossaryHash({})).toBe("");
    });

    it("should generate deterministic hash independent of key insertion order", () => {
      const g1 = { A: "1", B: "2" };
      const g2 = { B: "2", A: "1" };
      expect(computeGlossaryHash(g1)).toBe(computeGlossaryHash(g2));
      expect(computeGlossaryHash(g1).length).toBeGreaterThan(0);
    });
  });
});
