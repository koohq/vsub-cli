import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  compareSemVer,
  determineNodeUpdate,
  formatGithubOutputs,
  type NodeRelease,
  parseSemVer,
  readCurrentNodeVersion,
  readMiseNodeVersion,
  updateMiseNodeVersion,
} from "./check-node-update.js";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const miseContent = '[tools]\nnode = "26.8.2"\npnpm = "latest"\n';
const missingNodeContent = '[tools]\npnpm = "latest"\n';

describe("check-node-update", () => {
  describe("parseSemVer & compareSemVer", () => {
    it("parses valid version strings with or without v prefix", () => {
      expect(parseSemVer("v26.9.0")).toEqual({
        major: 26,
        minor: 9,
        patch: 0,
        raw: "26.9.0",
      });
      expect(parseSemVer("26.8.2")).toEqual({
        major: 26,
        minor: 8,
        patch: 2,
        raw: "26.8.2",
      });
    });

    it("throws on invalid version strings", () => {
      expect(() => parseSemVer("invalid")).toThrow();
      expect(() => parseSemVer("26.8")).toThrow();
    });

    it("compares semver correctly", () => {
      const v26_8_1 = parseSemVer("26.8.1");
      const v26_8_2 = parseSemVer("26.8.2");
      const v26_9_0 = parseSemVer("26.9.0");
      const v27_0_0 = parseSemVer("27.0.0");

      expect(compareSemVer(v26_8_2, v26_8_1)).toBeGreaterThan(0);
      expect(compareSemVer(v26_8_1, v26_8_2)).toBeLessThan(0);
      expect(compareSemVer(v26_8_2, v26_8_2)).toBe(0);
      expect(compareSemVer(v26_9_0, v26_8_2)).toBeGreaterThan(0);
      expect(compareSemVer(v27_0_0, v26_9_0)).toBeGreaterThan(0);
    });
  });

  describe("determineNodeUpdate", () => {
    const mockReleases: NodeRelease[] = [
      { version: "v26.9.0", date: "2026-09-16" },
      { version: "v26.8.2", date: "2026-09-09" },
      { version: "v26.8.1", date: "2026-08-26" },
      { version: "v26.8.0", date: "2026-08-26" },
    ];

    it("returns needsUpdate=false when already on latest version", () => {
      const res = determineNodeUpdate("26.9.0", mockReleases, {
        now: new Date("2026-09-17T00:00:00Z"),
      });
      expect(res.needsUpdate).toBe(false);
      expect(res.reason).toContain("Already on or ahead");
    });

    it("holds minor .0 release when within 7-day cooldown", () => {
      // 26.9.0 released 2026-09-16, checked 2026-09-17 (1 day elapsed)
      const res = determineNodeUpdate("26.8.2", mockReleases, {
        now: new Date("2026-09-17T00:00:00Z"),
      });
      expect(res.needsUpdate).toBe(false);
      expect(res.targetVersion).toBe("26.9.0");
      expect(res.reason).toContain("within cooldown");
      expect(res.reason).toContain("requires 7 days");
    });

    it("approves minor .0 release when 7-day cooldown passes", () => {
      // 26.9.0 released 2026-09-16, checked 2026-09-24 (8 days elapsed)
      const res = determineNodeUpdate("26.8.2", mockReleases, {
        now: new Date("2026-09-24T00:00:00Z"),
      });
      expect(res.needsUpdate).toBe(true);
      expect(res.targetVersion).toBe("26.9.0");
      expect(res.reason).toContain("passed 7-day cooldown");
    });

    it("bypasses cooldown when force=true", () => {
      const res = determineNodeUpdate("26.8.2", mockReleases, {
        now: new Date("2026-09-17T00:00:00Z"),
        force: true,
      });
      expect(res.needsUpdate).toBe(true);
      expect(res.targetVersion).toBe("26.9.0");
      expect(res.reason).toContain("forced by options");
    });

    it("handles patch updates with 3-day cooldown", () => {
      const patchReleases: NodeRelease[] = [
        { version: "v26.8.2", date: "2026-09-09" },
        { version: "v26.8.1", date: "2026-08-26" },
      ];

      // Checked 1 day after release -> hold
      const holdRes = determineNodeUpdate("26.8.1", patchReleases, {
        now: new Date("2026-09-10T00:00:00Z"),
      });
      expect(holdRes.needsUpdate).toBe(false);
      expect(holdRes.reason).toContain("requires 3 days");

      // Checked 4 days after release -> approve
      const passRes = determineNodeUpdate("26.8.1", patchReleases, {
        now: new Date("2026-09-13T00:00:00Z"),
      });
      expect(passRes.needsUpdate).toBe(true);
      expect(passRes.targetVersion).toBe("26.8.2");
      expect(passRes.reason).toContain("passed 3-day cooldown");
    });

    it("prioritizes .1 patch over .0 minor and applies patch cooldown", () => {
      const releasesWithPatch: NodeRelease[] = [
        { version: "v26.9.1", date: "2026-09-18" },
        { version: "v26.9.0", date: "2026-09-16" },
        { version: "v26.8.2", date: "2026-09-09" },
      ];

      // Checked 2026-09-22: 26.9.1 released 4 days ago -> meets 3-day patch cooldown
      const res = determineNodeUpdate("26.8.2", releasesWithPatch, {
        now: new Date("2026-09-22T00:00:00Z"),
      });
      expect(res.needsUpdate).toBe(true);
      expect(res.targetVersion).toBe("26.9.1");
      expect(res.reason).toContain("Patch release passed 3-day cooldown");
    });

    describe("security releases", () => {
      const securityMinorReleases: NodeRelease[] = [
        { version: "v26.15.0", date: "2026-12-07", security: true },
        { version: "v26.14.0", date: "2026-11-30", security: false },
        { version: "v26.13.1", date: "2026-11-10", security: true },
      ];

      it("selects a security .0 release without waiting for the cooldown", () => {
        const res = determineNodeUpdate("26.14.0", securityMinorReleases, {
          now: new Date("2026-12-09T00:00:00Z"),
        });

        expect(res).toMatchObject({
          needsUpdate: true,
          targetVersion: "26.15.0",
          releaseDate: "2026-12-07",
          daysAgo: 2,
          security: true,
          cooldownStatus: "Security release: cooldown skipped (2 days since release)",
        });
        expect(res.reason).toContain("Security release 26.15.0 skips the cooldown");
      });

      it("selects a security patch release on its release day", () => {
        const res = determineNodeUpdate(
          "26.8.1",
          [
            { version: "v26.8.2", date: "2026-09-09", security: true },
            { version: "v26.8.1", date: "2026-08-26" },
          ],
          { now: new Date("2026-09-09T00:00:00Z") },
        );

        expect(res).toMatchObject({
          needsUpdate: true,
          targetVersion: "26.8.2",
          security: true,
          cooldownStatus: "Security release: cooldown skipped (0 days since release)",
        });
      });

      it("selects an older security release while a newer regular release is in cooldown", () => {
        const res = determineNodeUpdate(
          "26.14.0",
          [{ version: "v26.16.0", date: "2026-12-08", security: false }, ...securityMinorReleases],
          { now: new Date("2026-12-09T00:00:00Z") },
        );

        expect(res).toMatchObject({ needsUpdate: true, targetVersion: "26.15.0", security: true });
      });

      it("keeps the cooldown for regular releases even when the current release was a security one", () => {
        const releases: NodeRelease[] = [
          { version: "v26.14.0", date: "2026-11-30", security: false },
          { version: "v26.13.1", date: "2026-11-10", security: true },
        ];

        const res = determineNodeUpdate("26.13.1", releases, {
          now: new Date("2026-12-01T00:00:00Z"),
        });

        expect(res.needsUpdate).toBe(false);
        expect(res.targetVersion).toBe("26.14.0");
        expect(res.reason).toContain("requires 7 days");
        expect(res.security).toBeUndefined();
        expect(res.cooldownStatus).toBeUndefined();
      });

      it("still prefers a later regular patch over a security .0 and waits for its cooldown", () => {
        const releases: NodeRelease[] = [
          { version: "v26.15.1", date: "2026-12-08", security: false },
          ...securityMinorReleases,
        ];

        const holdRes = determineNodeUpdate("26.14.0", releases, {
          now: new Date("2026-12-09T00:00:00Z"),
        });
        expect(holdRes.needsUpdate).toBe(false);
        expect(holdRes.targetVersion).toBe("26.15.1");
        expect(holdRes.reason).toContain("requires 3 days");

        const passRes = determineNodeUpdate("26.14.0", releases, {
          now: new Date("2026-12-11T00:00:00Z"),
        });
        expect(passRes).toMatchObject({
          needsUpdate: true,
          targetVersion: "26.15.1",
          security: false,
          cooldownStatus: "Passed 3-day cooldown (3 days since release)",
        });
      });
    });

    describe("cooldown status", () => {
      it("reports a passed cooldown", () => {
        const res = determineNodeUpdate("26.8.2", mockReleases, {
          now: new Date("2026-09-24T00:00:00Z"),
        });

        expect(res.security).toBe(false);
        expect(res.cooldownStatus).toBe("Passed 7-day cooldown (8 days since release)");
      });

      it("reports a forced update only when the cooldown was actually bypassed", () => {
        const forcedRes = determineNodeUpdate("26.8.2", mockReleases, {
          now: new Date("2026-09-17T00:00:00Z"),
          force: true,
        });
        expect(forcedRes.cooldownStatus).toBe("Cooldown bypassed by force (1 day since release)");

        const securityRes = determineNodeUpdate(
          "26.8.2",
          [{ version: "v26.9.0", date: "2026-09-16", security: true }, ...mockReleases.slice(1)],
          { now: new Date("2026-09-17T00:00:00Z"), force: true },
        );
        expect(securityRes).toMatchObject({
          targetVersion: "26.9.0",
          security: true,
          cooldownStatus: "Security release: cooldown skipped (1 day since release)",
        });
      });
    });
  });

  describe("formatGithubOutputs", () => {
    const currentRelease: NodeRelease = { version: "v26.8.2", date: "2026-09-09" };
    const now = new Date("2026-09-18T00:00:00Z");

    it("adds the security flag and cooldown status for an update", () => {
      const res = determineNodeUpdate(
        "26.8.2",
        [{ version: "v26.9.0", date: "2026-09-16", security: true }, currentRelease],
        { now },
      );

      expect(formatGithubOutputs(res)).toBe(
        [
          "needs_update=true",
          "new_version=26.9.0",
          "old_version=26.8.2",
          "release_date=2026-09-16",
          "days_ago=2",
          "security=true",
          "cooldown_status=Security release: cooldown skipped (2 days since release)",
          "",
        ].join("\n"),
      );
    });

    it("writes only needs_update=false when no update is needed", () => {
      const res = determineNodeUpdate("26.8.2", [currentRelease], { now });

      expect(formatGithubOutputs(res)).toBe("needs_update=false\n");
    });
  });

  describe("readMiseNodeVersion", () => {
    it.each([miseContent, miseContent.replaceAll("\n", "\r\n"), 'node="26.8.2"'])(
      "reads the version from %j",
      (content) => {
        expect(readMiseNodeVersion(content)).toBe("26.8.2");
      },
    );

    it.each([
      '[tools]\n# node = "1.0.0"\nnodejs = "1.0.0"\n',
      '[tools]\nnode = { version = "1.0.0" }\n',
      missingNodeContent,
    ])("throws when %j has no supported Node version line", (content) => {
      expect(() => readMiseNodeVersion(content)).toThrow(/No node .* in mise\.toml/);
    });
  });

  describe("mise.toml files", () => {
    let tmpDir: string;
    let miseTomlFile: string;

    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "node-update-test-"));
      miseTomlFile = path.join(tmpDir, "mise.toml");
    });

    afterEach(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it("updates only the Node version, preserving CRLF and the file ending", () => {
      fs.writeFileSync(
        miseTomlFile,
        '[tools]\r\n# node = "1.0.0"\r\n  node  =  "26.8.2" # pinned\r\npnpm = "latest"',
        "utf-8",
      );

      updateMiseNodeVersion(tmpDir, "26.9.0");

      expect(fs.readFileSync(miseTomlFile, "utf-8")).toBe(
        '[tools]\r\n# node = "1.0.0"\r\n  node  =  "26.9.0" # pinned\r\npnpm = "latest"',
      );
      expect(fs.readdirSync(tmpDir)).toEqual(["mise.toml"]);
    });

    it("throws without creating files when mise.toml is missing", () => {
      expect(() => updateMiseNodeVersion(tmpDir, "26.9.0")).toThrow("mise.toml not found at");
      expect(fs.readdirSync(tmpDir)).toEqual([]);
    });

    it("throws without changing the file when the Node version line is missing", () => {
      fs.writeFileSync(miseTomlFile, missingNodeContent, "utf-8");

      expect(() => updateMiseNodeVersion(tmpDir, "26.9.0")).toThrow(/No node .* in mise\.toml/);
      expect(fs.readFileSync(miseTomlFile, "utf-8")).toBe(missingNodeContent);
      expect(fs.readdirSync(tmpDir)).toEqual(["mise.toml"]);
    });

    it("reads the current Node version from mise.toml", () => {
      fs.writeFileSync(miseTomlFile, miseContent, "utf-8");

      expect(readCurrentNodeVersion(tmpDir)).toBe("26.8.2");
    });

    it("throws when reading a missing mise.toml", () => {
      expect(() => readCurrentNodeVersion(tmpDir)).toThrow("mise.toml not found at");
    });
  });

  it("reads a pinned SemVer from the repository's mise.toml", () => {
    const version = readCurrentNodeVersion(repoRoot);

    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(parseSemVer(version).raw).toBe(version);
  });
});
