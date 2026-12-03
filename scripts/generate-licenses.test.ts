import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  collectDependencyLicenses,
  generateLicenseFiles,
  pickLicenseFileName,
  renderLicensesDataModule,
} from "./generate-licenses.js";

let rootDir: string;
const dataPath = "src/licenses.data.ts";
const noticesPath = "dist/THIRD_PARTY_LICENSES.txt";
const fallback = "License type: MIT (no separate LICENSE file found)";

interface DependencyFields {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

function writeFile(relativePath: string, content: string): void {
  const filePath = path.join(rootDir, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf-8");
}

function writeProject(dependencies: DependencyFields): void {
  writeFile("package.json", JSON.stringify({ name: "dummy-project", ...dependencies }));
}

function writePackage(
  relativePath: string,
  dependencies: DependencyFields = {},
  version = "1.0.0",
  files: Record<string, string> = {},
): void {
  const dir = `node_modules/${relativePath}`;
  writeFile(
    `${dir}/package.json`,
    JSON.stringify({ name: path.basename(relativePath), version, license: "MIT", ...dependencies }),
  );
  for (const [name, content] of Object.entries(files)) {
    writeFile(`${dir}/${name}`, content);
  }
}

function licenses() {
  return collectDependencyLicenses(rootDir);
}

function packageIds(): string[] {
  return licenses().map(({ name, version }) => `${name}@${version}`);
}

beforeEach(() => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "vsub-generate-licenses-"));
  writeProject({ dependencies: { "dummy-a": "^1.0.0" } });
  fs.mkdirSync(path.join(rootDir, "src"));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(rootDir, { recursive: true, force: true });
});

describe("dependency license collection", () => {
  it.each(["dummy-b", "dummy-a/node_modules/dummy-b"])(
    "finds a transitive dependency at %s",
    (relativePath) => {
      writePackage("dummy-a", { dependencies: { "dummy-b": "^1.0.0" } });
      writePackage(relativePath);
      expect(packageIds()).toEqual(["dummy-a@1.0.0", "dummy-b@1.0.0"]);
    },
  );

  it("resolves dependencies from the installed package's real directory", () => {
    const virtualModules = ".pnpm/dummy-a@1.0.0/node_modules";
    writePackage(`${virtualModules}/dummy-a`, { dependencies: { "dummy-b": "^1.0.0" } });
    writePackage(`${virtualModules}/dummy-b`);
    fs.symlinkSync(
      path.join(rootDir, "node_modules", virtualModules, "dummy-a"),
      path.join(rootDir, "node_modules", "dummy-a"),
      "junction",
    );
    expect(packageIds()).toEqual(["dummy-a@1.0.0", "dummy-b@1.0.0"]);
  });

  it("sorts distinct versions and lists repeated name-version pairs once", () => {
    writeProject({ dependencies: { "dummy-b": "*", "dummy-c": "*", "dummy-a": "*" } });
    writePackage("dummy-a", { dependencies: { "dummy-c": "^2.0.0" } });
    writePackage("dummy-b", { dependencies: { "dummy-c": "^1.0.0" } });
    writePackage("dummy-a/node_modules/dummy-c", {}, "2.0.0");
    writePackage("dummy-b/node_modules/dummy-c");
    writePackage("dummy-c");
    expect(packageIds()).toEqual([
      "dummy-a@1.0.0",
      "dummy-b@1.0.0",
      "dummy-c@1.0.0",
      "dummy-c@2.0.0",
    ]);
  });

  it("visits each package in a cycle once", () => {
    writePackage("dummy-a", { dependencies: { "dummy-b": "*" } });
    writePackage("dummy-b", { dependencies: { "dummy-a": "*" } });
    expect(packageIds()).toEqual(["dummy-a@1.0.0", "dummy-b@1.0.0"]);
  });

  it("follows installed optional dependencies and reports only missing required dependencies", () => {
    writeProject({
      dependencies: { "dummy-a": "*", "dummy-missing-root-optional": "*" },
      optionalDependencies: { "dummy-root-optional": "*", "dummy-missing-root-optional": "*" },
      devDependencies: { "dummy-dev": "*" },
    });
    writePackage("dummy-a", {
      dependencies: { "dummy-required": "^2.0.0" },
      optionalDependencies: { "dummy-missing-optional": "*", "dummy-optional": "*" },
      peerDependencies: { "dummy-peer": "*" },
    });
    for (const name of ["dummy-dev", "dummy-peer", "dummy-optional", "dummy-root-optional"]) {
      writePackage(name);
    }
    expect(packageIds()).toEqual([
      "dummy-a@1.0.0",
      "dummy-optional@1.0.0",
      "dummy-required@^2.0.0",
      "dummy-root-optional@1.0.0",
    ]);
    expect(licenses().find(({ name }) => name === "dummy-required")?.license).toBe("UNKNOWN");
  });
});

describe("license and notice text", () => {
  it.each(["license", "License", "license.md"])(
    "recognizes %s without case sensitivity",
    (name) => {
      expect(pickLicenseFileName([name])).toBe(name);
    },
  );

  it("uses the established license filename priority", () => {
    expect(pickLicenseFileName(["README.md", "LICENSE.txt", "LICENSE"])).toBe("LICENSE");
    expect(pickLicenseFileName(["README.md"])).toBeUndefined();
  });

  it.each([
    [
      "lowercase license filename",
      { license: "Dummy lowercase license" },
      "Dummy lowercase license",
    ],
    [
      "setext section followed by an ATX heading",
      {
        "readme.markdown":
          "# Dummy\n\nLicense\n-------\n\nCopyright &copy; Dummy\n\nDummy terms\n\n## Other\nDiscard",
      },
      "Copyright &copy; Dummy\n\nDummy terms",
    ],
    [
      "ATX section followed by another ATX heading",
      { "README.md": "## License\n\nDummy ATX terms\n\n## Other\nDiscard" },
      "Dummy ATX terms",
    ],
    [
      "ATX section followed by a setext heading",
      {
        README:
          "###### Licence ######\r\n\r\nDummy terms\r\n  Indented line\r\n\r\nOther\r\n===\r\nDiscard",
      },
      "Dummy terms\r\n  Indented line",
    ],
    ["section at the end of the file", { README: "Licence\n===\n\nDummy terms\n" }, "Dummy terms"],
    ["no license section", { "README.md": "# Dummy\nNo license here." }, fallback],
    ["empty license section", { "README.md": "# License\n\n# Other\nDiscard" }, fallback],
    [
      "license and notice files",
      { LICENSE: "Dummy license", "notice.txt": "Dummy notice" },
      "Dummy license\n\n--- NOTICE ---\nDummy notice",
    ],
  ])("extracts text for %s", (_label, files, expected) => {
    writePackage("dummy-a", {}, "1.0.0", files);
    expect(licenses()[0]?.licenseText).toBe(expected);
  });

  it("embeds license text once and preserves metadata", () => {
    const data = renderLicensesDataModule([
      { name: "dummy-a", version: "1.0.0", license: "MIT", licenseText: "Unique dummy terms" },
    ]);
    expect(data).not.toContain("licenseText");
    expect(data.match(/Unique dummy terms/g)).toHaveLength(1);
    expect(data).toContain("npm dependencies, direct and indirect");
  });
});

describe("Node.js runtime notice", () => {
  it.each([
    ["runtime/bin/LICENSE", "26.0.0"],
    ["runtime/LICENSE", "v26.0.0"],
  ])("prepends the runtime with %s", (file, version) => {
    writePackage("dummy-a");
    const execPath = path.join(rootDir, "runtime/bin/node");
    writeFile("runtime/bin/node", "");
    writeFile(file, "Dummy runtime terms\n\nDummy bundled component terms\n");
    vi.spyOn(console, "log").mockImplementation(() => {});

    generateLicenseFiles(rootDir, { execPath, version });

    const notices = fs.readFileSync(path.join(rootDir, noticesPath), "utf-8");
    const data = fs.readFileSync(path.join(rootDir, dataPath), "utf-8");
    for (const output of [notices, data]) {
      expect(output.match(/Package: +[^\s\\]+/g)).toEqual([
        "Package:    Node.js@26.0.0",
        "Package:    dummy-a@1.0.0",
      ]);
      expect(output).toContain("Dummy runtime terms");
      expect(output).toContain("Dummy bundled component terms");
      expect(output).toContain("MIT and others");
      expect(output).toContain("https://github.com/nodejs/node");
    }
    expect(data).toMatch(/EMBEDDED_LICENSES[^=]*= \[\s*\{\s*"name": "Node.js"/);
  });

  it("writes neither output when the runtime license is missing", () => {
    const execPath = path.join(rootDir, "runtime/bin/node");
    writeFile("runtime/bin/node", "");
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(() => generateLicenseFiles(rootDir, { execPath })).toThrow("Node.js LICENSE not found");
    expect(fs.existsSync(path.join(rootDir, noticesPath))).toBe(false);
    expect(fs.existsSync(path.join(rootDir, dataPath))).toBe(false);
  });
});
