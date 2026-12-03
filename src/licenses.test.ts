import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import {
  formatLicenseSummary,
  getEmbeddedLicenses,
  getThirdPartyLicensesText,
  type PrintLicensesOptions,
  printLicenses,
} from "./licenses.js";

function captureLicenses(options: PrintLicensesOptions = {}): string {
  const chunks: string[] = [];
  printLicenses({ ...options, output: { write: (text) => chunks.push(text) } });
  return stripVTControlCharacters(chunks.join(""));
}

describe("licenses", () => {
  it("should return valid embedded licenses", () => {
    const licenses = getEmbeddedLicenses();
    expect(licenses.length).toBeGreaterThan(0);

    const pkgNames = licenses.map((l) => l.name);
    expect(pkgNames).toContain("commander");
    expect(pkgNames).toContain("dotenv");
    expect(pkgNames).toContain("execa");
    expect(pkgNames).toContain("groq-sdk");
    expect(pkgNames).toContain("@google/genai");

    for (const lic of licenses) {
      expect(lic.name).toBeTypeOf("string");
      expect(lic.version).toBeTypeOf("string");
      expect(lic.license).toBeTypeOf("string");
      expect(lic).not.toHaveProperty("licenseText");
    }
  });

  it("should return valid full third party licenses text", () => {
    const text = getThirdPartyLicensesText();
    expect(text).toContain("THIRD-PARTY SOFTWARE NOTICES");
    expect(text).toContain("commander@");
    expect(text).toContain("Apache License");
  });

  it("should print licenses summary in English by default with custom output stream", () => {
    const output = captureLicenses();
    expect(output).toContain("vsub-cli Third-Party Software Licenses");
    expect(output).toContain(
      "vsub-cli uses the following third-party open-source software (the standalone executables bundle these packages together with the Node.js runtime).",
    );
    expect(output).toContain("Each line shows the name, version, license, and repository.");
    expect(output).toMatch(/^commander +v\S+ +\[MIT\] {2}\S+$/m);
    expect(output).toMatch(/^ws +v\S+ +\[MIT\] {2}\S+$/m);
    expect(output).toContain("* Full license text is available via `vsub licenses --full`");
    expect(output).not.toContain("Permission is hereby granted");
  });

  it("should print licenses summary in Japanese when lang is 'ja'", () => {
    const output = captureLicenses({ lang: "ja" });
    expect(output).toContain("vsub-cli サードパーティライセンス一覧");
    expect(output).toContain(
      "vsub-cli は、次のサードパーティのオープンソースソフトウェアを使っています（単体の実行ファイルは、これらのパッケージと Node.js 本体を含みます）。",
    );
    expect(output).toContain("各行は、名前・版・ライセンス・リポジトリです。");
  });

  it("should print full license text when full option is true", () => {
    const output = captureLicenses({ full: true });
    expect(output).toContain("THIRD-PARTY SOFTWARE NOTICES");
    expect(output).toContain("Permission is hereby granted");
    expect(output).toBe(`${getThirdPartyLicensesText()}\n`);
  });

  it("aligns the name and version and keeps the optional repository on the same line", () => {
    const lines = formatLicenseSummary([
      { name: "dummy-a", version: "1.0.0", license: "MIT" },
      {
        name: "dummy-long",
        version: "10.0.0",
        license: "Apache-2.0",
        repository: "git+https://example.com/dummy-long.git",
      },
    ]);
    expect(lines.map(stripVTControlCharacters)).toEqual([
      "dummy-a     v1.0.0   [MIT]",
      "dummy-long  v10.0.0  [Apache-2.0]  git+https://example.com/dummy-long.git",
    ]);
  });
});
