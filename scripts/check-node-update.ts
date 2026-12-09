import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MISE_NODE_VERSION_LINE = /^([ \t]*node[ \t]*=[ \t]*)"([^"\r\n]+)"/m;

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  raw: string;
}

export interface NodeRelease {
  version: string;
  date: string;
  lts?: boolean | string;
  security?: boolean;
}

export interface DetermineUpdateOptions {
  now?: Date;
  force?: boolean;
  patchCooldownDays?: number;
  minorCooldownDays?: number;
}

export interface NodeUpdateResult {
  needsUpdate: boolean;
  currentVersion: string;
  targetVersion?: string;
  releaseDate?: string;
  daysAgo?: number;
  /** Whether the selected release is a security release (set only when an update is selected). */
  security?: boolean;
  /** One-line cooldown summary for the PR and commit bodies (set only when an update is selected). */
  cooldownStatus?: string;
  reason: string;
}

function formatDaysSinceRelease(days: number): string {
  return `${days} ${days === 1 ? "day" : "days"} since release`;
}

/**
 * Parses a version string like "v26.9.0" or "26.8.2" into SemVer object.
 */
export function parseSemVer(versionStr: string): SemVer {
  const clean = versionStr.trim().replace(/^v/, "");
  const parts = clean.split(".").map((p) => Number.parseInt(p, 10));
  const major = parts[0];
  const minor = parts[1];
  const patch = parts[2];
  if (
    parts.length < 3 ||
    major === undefined ||
    minor === undefined ||
    patch === undefined ||
    Number.isNaN(major) ||
    Number.isNaN(minor) ||
    Number.isNaN(patch)
  ) {
    throw new Error(`Invalid SemVer string: ${versionStr}`);
  }
  return {
    major,
    minor,
    patch,
    raw: clean,
  };
}

/**
 * Compares two SemVer objects.
 * Returns > 0 if a > b, < 0 if a < b, and 0 if equal.
 */
export function compareSemVer(a: SemVer, b: SemVer): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

/**
 * Evaluates available releases against current version and cooldown criteria.
 */
export function determineNodeUpdate(
  currentVersionStr: string,
  releases: NodeRelease[],
  options: DetermineUpdateOptions = {},
): NodeUpdateResult {
  const current = parseSemVer(currentVersionStr);
  const now = options.now ?? new Date();
  const patchCooldownDays = options.patchCooldownDays ?? 3;
  const minorCooldownDays = options.minorCooldownDays ?? 7;

  // Filter releases for the same major version
  const majorReleases = releases
    .filter((r) => r.version.startsWith(`v${current.major}.`))
    .map((r) => ({
      release: r,
      semver: parseSemVer(r.version),
    }))
    .sort((a, b) => compareSemVer(b.semver, a.semver));

  const latest = majorReleases[0];
  if (!latest) {
    return {
      needsUpdate: false,
      currentVersion: current.raw,
      reason: `No releases found for major version ${current.major}`,
    };
  }

  if (compareSemVer(latest.semver, current) <= 0) {
    return {
      needsUpdate: false,
      currentVersion: current.raw,
      reason: `Already on or ahead of latest major ${current.major} release (${latest.semver.raw})`,
    };
  }

  // Iterate from newest to older candidate to find the best eligible version
  for (const candidate of majorReleases) {
    if (compareSemVer(candidate.semver, current) <= 0) {
      break;
    }

    const releaseDate = new Date(`${candidate.release.date}T00:00:00Z`);
    const diffMs = now.getTime() - releaseDate.getTime();
    const daysAgo = Math.max(0, diffMs / (1000 * 60 * 60 * 24));
    const isSecurity = candidate.release.security === true;
    const select = (reason: string, cooldownStatus: string): NodeUpdateResult => ({
      needsUpdate: true,
      currentVersion: current.raw,
      targetVersion: candidate.semver.raw,
      releaseDate: candidate.release.date,
      daysAgo: Math.floor(daysAgo),
      security: isSecurity,
      cooldownStatus: `${cooldownStatus} (${formatDaysSinceRelease(Math.floor(daysAgo))})`,
      reason,
    });

    const isMinorFirstRelease = candidate.semver.patch === 0;

    if (isMinorFirstRelease) {
      // Check if a subsequent patch (.1+) has already been released for this minor
      const hasFollowupPatch = majorReleases.some(
        (r) =>
          r.semver.minor === candidate.semver.minor &&
          r.semver.patch > 0 &&
          compareSemVer(r.semver, candidate.semver) > 0,
      );

      // If a .1+ patch exists, we prefer the patch (which will be evaluated on its own iteration).
      // This never skips the newest candidate, so force still selects the newest release.
      if (hasFollowupPatch) {
        continue;
      }
    }

    // A security release skips the cooldown, judged by the candidate's own security flag
    if (isSecurity) {
      return select(
        `Security release ${candidate.semver.raw} skips the cooldown (${daysAgo.toFixed(1)} days elapsed)`,
        "Security release: cooldown skipped",
      );
    }

    // Initial .0 release requires minorCooldownDays (default 7 days), a patch patchCooldownDays (default 3 days)
    const cooldownDays = isMinorFirstRelease ? minorCooldownDays : patchCooldownDays;
    if (daysAgo >= cooldownDays) {
      return select(
        `${isMinorFirstRelease ? "Minor release .0" : "Patch release"} passed ${cooldownDays}-day cooldown (${daysAgo.toFixed(1)} days elapsed)`,
        `Passed ${cooldownDays}-day cooldown`,
      );
    }

    if (options.force) {
      return select(
        `Update forced by options (${candidate.semver.raw})`,
        "Cooldown bypassed by force",
      );
    }
  }

  // If we reach here, newer versions exist but are still in cooldown
  const candidate = latest;
  const releaseDate = new Date(`${candidate.release.date}T00:00:00Z`);
  const daysAgo = Math.max(0, (now.getTime() - releaseDate.getTime()) / (1000 * 60 * 60 * 24));
  const requiredDays = candidate.semver.patch === 0 ? minorCooldownDays : patchCooldownDays;

  return {
    needsUpdate: false,
    currentVersion: current.raw,
    targetVersion: candidate.semver.raw,
    releaseDate: candidate.release.date,
    daysAgo: Math.floor(daysAgo),
    reason: `Candidate ${candidate.semver.raw} (released ${candidate.release.date}, ${daysAgo.toFixed(1)} days ago) is within cooldown (requires ${requiredDays} days)`,
  };
}

/**
 * Reads the first quoted Node.js version assignment from mise.toml content.
 */
export function readMiseNodeVersion(content: string): string {
  const version = MISE_NODE_VERSION_LINE.exec(content)?.[2];
  if (version === undefined) {
    throw new Error('No node = "<version>" line found in mise.toml');
  }
  return version;
}

function readMiseToml(miseTomlPath: string): string {
  if (!fs.existsSync(miseTomlPath)) {
    throw new Error(`mise.toml not found at ${miseTomlPath}`);
  }
  return fs.readFileSync(miseTomlPath, "utf-8");
}

export function readCurrentNodeVersion(rootDir: string): string {
  return readMiseNodeVersion(readMiseToml(path.join(rootDir, "mise.toml")));
}

/**
 * Updates the Node.js version in mise.toml with the new target version.
 */
export function updateMiseNodeVersion(rootDir: string, newVersion: string): void {
  const miseTomlPath = path.join(rootDir, "mise.toml");
  const content = readMiseToml(miseTomlPath);
  readMiseNodeVersion(content);
  const updatedContent = content.replace(
    MISE_NODE_VERSION_LINE,
    (_match, prefix: string) => `${prefix}"${newVersion}"`,
  );
  fs.writeFileSync(miseTomlPath, updatedContent, "utf-8");
  console.log(`Updated ${miseTomlPath} -> node = "${newVersion}"`);
}

/**
 * Formats the GitHub Actions step outputs read by .github/workflows/update-node.yml.
 */
export function formatGithubOutputs(result: NodeUpdateResult): string {
  if (!result.needsUpdate || !result.targetVersion) {
    return "needs_update=false\n";
  }
  const outputs = [
    `needs_update=true`,
    `new_version=${result.targetVersion}`,
    `old_version=${result.currentVersion}`,
    `release_date=${result.releaseDate}`,
    `days_ago=${result.daysAgo}`,
    `security=${result.security === true}`,
    `cooldown_status=${result.cooldownStatus}`,
  ];
  return `${outputs.join("\n")}\n`;
}

/**
 * Main execution function when run as CLI.
 */
export async function main(args: string[] = process.argv.slice(2)): Promise<void> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const rootDir = path.resolve(__dirname, "..");

  const isDryRun = args.includes("--dry-run");
  const isForce = args.includes("--force");

  const currentVersion = readCurrentNodeVersion(rootDir);

  console.log(`Checking Node.js updates for current version: ${currentVersion}...`);
  console.log(`Options: dry-run=${isDryRun}, force=${isForce}`);

  const res = await fetch("https://nodejs.org/dist/index.json");
  if (!res.ok) {
    throw new Error(`Failed to fetch nodejs releases: ${res.status} ${res.statusText}`);
  }
  const releases = (await res.json()) as NodeRelease[];

  const result = determineNodeUpdate(currentVersion, releases, { force: isForce });

  console.log(`Result: needsUpdate=${result.needsUpdate}`);
  console.log(`Reason: ${result.reason}`);

  const githubOutput = process.env["GITHUB_OUTPUT"];

  if (result.needsUpdate && result.targetVersion) {
    console.log(
      `\n🎉 Target Version Found: ${result.targetVersion} (Released: ${result.releaseDate})`,
    );
    console.log(`Cooldown: ${result.cooldownStatus}`);

    if (!isDryRun) {
      updateMiseNodeVersion(rootDir, result.targetVersion);
    } else {
      console.log(`[DRY-RUN] Skipped writing files.`);
    }

    // Set GitHub Actions outputs if running in CI
    if (githubOutput) {
      fs.appendFileSync(githubOutput, formatGithubOutputs(result), "utf-8");
      console.log("GitHub Actions step outputs configured.");
    }
  } else if (githubOutput) {
    fs.appendFileSync(githubOutput, formatGithubOutputs(result), "utf-8");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`Error checking Node.js updates:`, err);
    process.exit(1);
  });
}
