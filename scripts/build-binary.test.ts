import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { describe, expect, it } from "vitest";
import {
  computeFileSha256,
  createBundleOptions,
  getDefaultArchiveName,
  getDefaultBinaryName,
  parseBuildArgs,
} from "./build-binary.js";
import { collectDependencyLicenses } from "./generate-licenses.js";

describe("build-binary", () => {
  it("collects a license entry for every bundled package", async () => {
    const rootDir = fileURLToPath(new URL("../", import.meta.url));
    const { metafile } = await esbuild.build({
      ...createBundleOptions(rootDir, "0.0.0"),
      write: false,
      metafile: true,
    });
    const packageDirs = new Set<string>();
    for (const input of Object.keys(metafile.inputs)) {
      const segments = input.replaceAll("\\", "/").split("/");
      const modulesIndex = segments.lastIndexOf("node_modules");
      if (modulesIndex === -1) continue;

      const packageDepth = segments[modulesIndex + 1]?.startsWith("@") ? 2 : 1;
      packageDirs.add(segments.slice(0, modulesIndex + 1 + packageDepth).join("/"));
    }

    const bundledPackages = new Set<string>();
    for (const dir of packageDirs) {
      const packageJson = fs.readFileSync(path.resolve(rootDir, dir, "package.json"), "utf-8");
      const { name, version } = JSON.parse(packageJson) as { name: string; version: string };
      bundledPackages.add(`${name}@${version}`);
    }
    const coveredPackages = new Set(
      collectDependencyLicenses(rootDir).map(({ name, version }) => `${name}@${version}`),
    );
    expect(bundledPackages.size).toBeGreaterThan(0);
    expect([...bundledPackages].filter((pkg) => !coveredPackages.has(pkg))).toEqual([]);
  }, 60_000);

  describe("getDefaultBinaryName", () => {
    it("should resolve Windows x64 binary name", () => {
      expect(getDefaultBinaryName("win32", "x64")).toBe("vsub-windows-x64.exe");
    });

    it("should resolve Windows arm64 binary name", () => {
      expect(getDefaultBinaryName("win32", "arm64")).toBe("vsub-windows-arm64.exe");
    });

    it("should resolve Linux x64 binary name", () => {
      expect(getDefaultBinaryName("linux", "x64")).toBe("vsub-linux-x64");
    });

    it("should resolve Linux arm64 binary name", () => {
      expect(getDefaultBinaryName("linux", "arm64")).toBe("vsub-linux-arm64");
    });

    it("should resolve macOS arm64 binary name", () => {
      expect(getDefaultBinaryName("darwin", "arm64")).toBe("vsub-macos-arm64");
    });

    it("should resolve macOS x64 binary name", () => {
      expect(getDefaultBinaryName("darwin", "x64")).toBe("vsub-macos-x64");
    });
  });

  describe("getDefaultArchiveName", () => {
    it("should resolve Windows x64 zip archive name", () => {
      expect(getDefaultArchiveName("win32", "x64")).toBe("vsub-windows-x64.zip");
    });

    it("should resolve Windows arm64 zip archive name", () => {
      expect(getDefaultArchiveName("win32", "arm64")).toBe("vsub-windows-arm64.zip");
    });

    it("should resolve Linux x64 tar.gz archive name", () => {
      expect(getDefaultArchiveName("linux", "x64")).toBe("vsub-linux-x64.tar.gz");
    });

    it("should resolve Linux arm64 tar.gz archive name", () => {
      expect(getDefaultArchiveName("linux", "arm64")).toBe("vsub-linux-arm64.tar.gz");
    });

    it("should resolve macOS arm64 tar.gz archive name", () => {
      expect(getDefaultArchiveName("darwin", "arm64")).toBe("vsub-macos-arm64.tar.gz");
    });
  });

  describe("parseBuildArgs", () => {
    it("should parse bundle-only flag", () => {
      const opts = parseBuildArgs(["--bundle-only"]);
      expect(opts.bundleOnly).toBe(true);
    });

    it("should parse name, output-dir, checksum, skip-test, and archive flags", () => {
      const opts = parseBuildArgs([
        "--name",
        "custom-vsub.exe",
        "--output-dir",
        "./out",
        "--checksum",
        "--skip-test",
        "--archive",
        "--archive-name",
        "custom-vsub.zip",
      ]);
      expect(opts.name).toBe("custom-vsub.exe");
      expect(opts.outputDir).toBe("./out");
      expect(opts.checksum).toBe(true);
      expect(opts.skipTest).toBe(true);
      expect(opts.archive).toBe(true);
      expect(opts.archiveName).toBe("custom-vsub.zip");
    });

    it("should handle empty args", () => {
      const opts = parseBuildArgs([]);
      expect(opts.bundleOnly).toBeUndefined();
      expect(opts.name).toBeUndefined();
    });
  });

  describe("computeFileSha256", () => {
    it("should compute accurate sha256 of a file", () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vsub-sha-test-"));
      const filePath = path.join(tempDir, "test.txt");
      fs.writeFileSync(filePath, "hello world", "utf-8");

      const hash = computeFileSha256(filePath);
      // SHA-256 of "hello world" is b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9
      expect(hash).toBe("b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9");

      fs.rmSync(tempDir, { recursive: true, force: true });
    });
  });
});
