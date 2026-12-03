import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface PackageLicenseInfo {
  name: string;
  version: string;
  license: string;
  repository?: string | undefined;
  author?: string | undefined;
  licenseText?: string | undefined;
}

interface PackageManifest {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  license?: string;
  licenses?: { type?: string }[];
  repository?: string | { url?: string };
  author?: string | { name?: string };
}

interface NodeRuntime {
  execPath?: string | undefined;
  version?: string | undefined;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

/**
 * Common license filenames to search for in package directories.
 */
const LICENSE_FILENAMES = [
  "LICENSE",
  "LICENSE.md",
  "LICENSE.txt",
  "LICENCE",
  "LICENCE.md",
  "LICENCE.txt",
  "COPYING",
  "COPYING.md",
  "COPYING.txt",
];
const README_FILENAMES = ["README.md", "README.markdown", "README"];
const NOTICE_FILENAMES = ["NOTICE", "NOTICE.md", "NOTICE.txt"];

function pickFileName(fileNames: readonly string[], candidates: readonly string[]) {
  for (const candidate of candidates) {
    const lowerCase = candidate.toLowerCase();
    const match = fileNames.find((name) => name.toLowerCase() === lowerCase);
    if (match) return match;
  }
  return undefined;
}

export function pickLicenseFileName(fileNames: readonly string[]): string | undefined {
  return pickFileName(fileNames, LICENSE_FILENAMES);
}

/**
 * Resolves the location of a package in node_modules, supporting scoped packages.
 */
export function findPackageDir(fromDir: string, pkgName: string): string | null {
  let dir = path.resolve(fromDir);
  while (true) {
    if (path.basename(dir) !== "node_modules") {
      const candidate = path.join(dir, "node_modules", pkgName);
      if (fs.existsSync(path.join(candidate, "package.json"))) {
        return fs.realpathSync(candidate);
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function extractReadmeLicense(readme: string): string | undefined {
  const headings = readme.matchAll(
    /^ {0,3}(?:#{1,6}(?:[ \t]+([^\r\n]*))?$|([^\s\r\n][^\r\n]*)\r?\n {0,3}(?:=+|-+)[ \t]*$)/gm,
  );
  let sectionStart: number | undefined;
  let sectionEnd = readme.length;
  for (const heading of headings) {
    if (sectionStart !== undefined) {
      sectionEnd = heading.index;
      break;
    }
    const title = heading[1]?.replace(/[ \t]+#+[ \t]*$/, "") ?? heading[2];
    if (/^licen[cs]e$/i.test(title?.trim() ?? "")) {
      sectionStart = heading.index + heading[0].length;
    }
  }
  if (sectionStart === undefined) return undefined;

  const section = readme
    .slice(sectionStart, sectionEnd)
    .replace(/^(?:[^\S\r\n]*\r?\n)+|(?:\r?\n[^\S\r\n]*)+$/g, "");
  return section.trim() ? section : undefined;
}

function readPackageLicense(pkgDir: string, license: string): string {
  const fileNames = fs
    .readdirSync(pkgDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() || entry.isSymbolicLink())
    .map((entry) => entry.name)
    .sort();
  const licenseFile = pickLicenseFileName(fileNames);
  let licenseText: string | undefined;
  if (licenseFile) {
    licenseText = fs.readFileSync(path.join(pkgDir, licenseFile), "utf-8").trim();
  } else {
    const readmeFile = pickFileName(fileNames, README_FILENAMES);
    if (readmeFile) {
      licenseText = extractReadmeLicense(fs.readFileSync(path.join(pkgDir, readmeFile), "utf-8"));
    }
  }

  licenseText ||= `License type: ${license} (no separate LICENSE file found)`;
  const noticeFile = pickFileName(fileNames, NOTICE_FILENAMES);
  if (noticeFile) {
    const notice = fs.readFileSync(path.join(pkgDir, noticeFile), "utf-8").trim();
    licenseText += `\n\n--- NOTICE ---\n${notice}`;
  }
  return licenseText;
}

function readManifest(pkgDir: string): PackageManifest {
  return JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf-8")) as PackageManifest;
}

function packageLicense(
  manifest: PackageManifest,
  pkgDir: string,
  name: string,
  version: string,
): PackageLicenseInfo {
  const declaredLicense =
    manifest.license ||
    (Array.isArray(manifest.licenses)
      ? manifest.licenses.map(({ type }) => type).join(", ")
      : "UNKNOWN");
  const license = typeof declaredLicense === "string" ? declaredLicense : "UNKNOWN";
  return {
    name,
    version,
    license,
    repository:
      typeof manifest.repository === "string" ? manifest.repository : manifest.repository?.url,
    author: typeof manifest.author === "string" ? manifest.author : manifest.author?.name,
    licenseText: readPackageLicense(pkgDir, license),
  };
}

/**
 * Gathers license information for all production dependencies in package.json.
 */
export function collectDependencyLicenses(rootDir = ROOT_DIR): PackageLicenseInfo[] {
  const pkgJsonPath = path.join(rootDir, "package.json");
  if (!fs.existsSync(pkgJsonPath)) {
    throw new Error(`package.json not found at ${pkgJsonPath}`);
  }

  const visitedDirs = new Set([fs.realpathSync(rootDir)]);
  const results = new Map<string, PackageLicenseInfo>();

  function visitDependencies(dir: string, manifest: PackageManifest): void {
    const dependencies = { ...manifest.dependencies, ...manifest.optionalDependencies };
    for (const [dependency, range] of Object.entries(dependencies)) {
      const pkgDir = findPackageDir(dir, dependency);
      const requestedVersion = range || "unknown";
      const requestedId = `${dependency}@${requestedVersion}`;
      if (!pkgDir) {
        if (
          !Object.hasOwn(manifest.optionalDependencies ?? {}, dependency) &&
          !results.has(requestedId)
        ) {
          results.set(requestedId, {
            name: dependency,
            version: requestedVersion,
            license: "UNKNOWN",
            licenseText: "License file not found in node_modules.",
          });
        }
        continue;
      }
      if (visitedDirs.has(pkgDir)) continue;
      visitedDirs.add(pkgDir);

      let installed: PackageManifest;
      try {
        installed = readManifest(pkgDir);
      } catch {
        if (!results.has(requestedId)) {
          results.set(requestedId, {
            name: dependency,
            version: requestedVersion,
            license: "UNKNOWN",
          });
        }
        continue;
      }
      const name = installed.name || dependency;
      const version = installed.version || requestedVersion;
      const id = `${name}@${version}`;
      if (!results.has(id) || results.get(id)?.license === "UNKNOWN") {
        try {
          results.set(id, packageLicense(installed, pkgDir, name, version));
        } catch {
          if (!results.has(id)) results.set(id, { name, version, license: "UNKNOWN" });
        }
      }
      // Equal name-version pairs can still resolve different children from different directories.
      visitDependencies(pkgDir, installed);
    }
  }

  visitDependencies(rootDir, readManifest(rootDir));
  return [...results.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
}

/**
 * Formats license entries into a human-readable text document.
 */
export function formatLicensesText(licenses: PackageLicenseInfo[]): string {
  const lines: string[] = [];
  lines.push("================================================================================");
  lines.push("                          THIRD-PARTY SOFTWARE NOTICES                          ");
  lines.push("================================================================================");
  lines.push("");
  lines.push("vsub-cli uses the following third-party open-source software: its production");
  lines.push("npm dependencies, direct and indirect (bundled into the standalone executables),");
  lines.push("and, in the standalone executables only, the Node.js runtime.");
  lines.push("Each component is governed by its respective license terms below.");
  lines.push("");

  for (const item of licenses) {
    lines.push("--------------------------------------------------------------------------------");
    lines.push(`Package:    ${item.name}@${item.version}`);
    lines.push(`License:    ${item.license}`);
    if (item.repository) {
      lines.push(`Repository: ${item.repository}`);
    }
    if (item.author) {
      lines.push(`Author:     ${item.author}`);
    }
    lines.push("--------------------------------------------------------------------------------");
    lines.push("");
    lines.push(item.licenseText || "No license text provided.");
    lines.push("");
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Renders the contents of src/licenses.data.ts from collected license entries.
 */
export function renderLicensesDataModule(licenses: PackageLicenseInfo[]): string {
  const formattedText = formatLicensesText(licenses);
  return `// Auto-generated by scripts/generate-licenses.ts. Do not edit manually.
export interface EmbeddedLicense {
  name: string;
  version: string;
  license: string;
  repository?: string | undefined;
}

export const EMBEDDED_LICENSES: EmbeddedLicense[] = ${JSON.stringify(
    licenses.map((l) => ({
      name: l.name,
      version: l.version,
      license: l.license,
      repository: l.repository,
    })),
    null,
    2,
  )};

export const THIRD_PARTY_LICENSES_TEXT = ${JSON.stringify(formattedText)};
`;
}

/**
 * Generates src/licenses.data.ts only (no dist/ output).
 */
export function writeLicensesDataModule(rootDir = ROOT_DIR): void {
  const licenses = collectDependencyLicenses(rootDir);
  const dataTsPath = path.join(rootDir, "src", "licenses.data.ts");
  fs.writeFileSync(dataTsPath, renderLicensesDataModule(licenses), "utf-8");
}

/**
 * Writes THIRD_PARTY_LICENSES.txt to dist/ and generates src/licenses.data.ts.
 */
export function generateLicenseFiles(rootDir = ROOT_DIR, runtime: NodeRuntime = {}): void {
  const execDir = path.dirname(runtime.execPath ?? process.execPath);
  const licensePath = [path.join(execDir, "LICENSE"), path.join(execDir, "..", "LICENSE")].find(
    (candidate) => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile(),
  );
  if (!licensePath) {
    throw new Error(
      "Node.js LICENSE not found beside the running Node.js executable or in its parent directory. The standalone executable embeds this runtime and requires its license notice.",
    );
  }
  const nodeLicense: PackageLicenseInfo = {
    name: "Node.js",
    version: (runtime.version ?? process.version).replace(/^v/, ""),
    license: "MIT and others",
    repository: "https://github.com/nodejs/node",
    licenseText: fs.readFileSync(licensePath, "utf-8").trim(),
  };
  const licenses = [nodeLicense, ...collectDependencyLicenses(rootDir)];

  // 1. Write dist/THIRD_PARTY_LICENSES.txt
  const distDir = path.join(rootDir, "dist");
  if (!fs.existsSync(distDir)) {
    fs.mkdirSync(distDir, { recursive: true });
  }
  const txtPath = path.join(distDir, "THIRD_PARTY_LICENSES.txt");
  fs.writeFileSync(txtPath, formatLicensesText(licenses), "utf-8");

  // 2. Write src/licenses.data.ts
  const dataTsPath = path.join(rootDir, "src", "licenses.data.ts");
  fs.writeFileSync(dataTsPath, renderLicensesDataModule(licenses), "utf-8");
  console.log(`✔ Generated ${txtPath} and ${dataTsPath}`);
}

export function runLicensesCli(args: string[], rootDir = ROOT_DIR): void {
  if (args.includes("--data-only")) {
    writeLicensesDataModule(rootDir);
  } else {
    generateLicenseFiles(rootDir);
  }
}

// Run CLI when invoked directly
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runLicensesCli(process.argv.slice(2));
}
