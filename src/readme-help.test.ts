import fs from "node:fs";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import { createProgram } from "./cli.js";

// Both READMEs show the output of `vsub --help`. When one of these tests fails after an option or
// command changed, run `pnpm build`, then `node dist/index.js --help > help.txt` (writing to a file
// keeps the width at 80). Paste the output into README.md as is, and make the same change in
// README.ja.md, where only the description texts are translated.

type HelpItem = { term: string; column: number; description: string };

function actualHelp(): string {
  const program = createProgram();
  // The width decides where the text wraps, so do not depend on the terminal running the tests.
  program.configureOutput({ getOutHelpWidth: () => 80 });
  return stripVTControlCharacters(program.helpInformation()).trimEnd();
}

function readmeHelp(fileName: string): string {
  const readme = fs.readFileSync(new URL(`../${fileName}`, import.meta.url), "utf8");
  const listing = readme
    .replaceAll("\r\n", "\n")
    .match(/^```text\n(Usage: vsub \[options\].*?)\n```$/ms)?.[1];
  if (listing === undefined) {
    throw new Error(`${fileName} has no \`vsub --help\` listing`);
  }
  return listing;
}

/** Lines such as `  --verbose    Output detailed log messages`. */
function helpItems(help: string): HelpItem[] {
  return [...help.matchAll(/^( {2}(\S.*?) {2,})(\S.*)$/gm)].map(
    ([, lead = "", term = "", description = ""]) => ({ term, column: lead.length, description }),
  );
}

/** Lines that are not translated: the usage line and section headings such as `Options:`. */
function fixedLines(help: string): string[] {
  return help.split("\n").filter((line) => /^(Usage: .*|[A-Z][a-z]+:)$/.test(line));
}

/** Names that stay the same in a translation: environment variables, flags, and model IDs. */
function untranslatedNames(description: string): string[] {
  const names = description.match(/VSUB_\w+|--[a-z][a-z-]*|[a-z][\w/-]*-[\w.-]*\d[\w-]*/g) ?? [];
  return [...new Set(names)].sort();
}

describe("README help listings", () => {
  it("shows the actual `vsub --help` output in README.md", () => {
    expect(readmeHelp("README.md")).toBe(actualHelp());
  });

  it("lists the same items in the same order in README.ja.md", () => {
    const actual = actualHelp();
    const japanese = readmeHelp("README.ja.md");
    const layout = (help: string) => helpItems(help).map(({ term, column }) => ({ term, column }));

    expect(layout(actual).map(({ term }) => term)).toContain("-h, --help");
    expect(layout(japanese)).toEqual(layout(actual));
    expect(fixedLines(japanese)).toEqual(fixedLines(actual));
  });

  it("keeps environment variables, flags, and model names in the README.ja.md descriptions", () => {
    const names = (help: string) =>
      helpItems(help).map(({ term, description }) => ({
        term,
        names: untranslatedNames(description),
      }));

    expect(names(readmeHelp("README.ja.md"))).toEqual(names(actualHelp()));
  });
});
