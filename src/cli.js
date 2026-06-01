import { scanPath } from "./scanner.js";
import { checkPackages } from "./registry.js";
import {
  compareSeverity,
  formatFinding,
  normalizeSeverity,
  severityRank,
  summarizeFindings
} from "./reporter.js";

const DEFAULT_OPTIONS = {
  path: ".",
  ecosystems: new Set(["npm", "pypi"]),
  json: false,
  offline: false,
  includeDev: true,
  failOn: "high",
  newPackageDays: 30,
  cachePath: undefined,
  ignore: new Set()
};

export async function runCli(argv = []) {
  const options = parseArgs(argv);

  if (options.help) {
    console.log(helpText());
    return;
  }

  if (options.version) {
    const { readFile } = await import("node:fs/promises");
    const { fileURLToPath } = await import("node:url");
    const { dirname, join } = await import("node:path");
    const here = dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(await readFile(join(here, "..", "package.json"), "utf8"));
    console.log(pkg.version);
    return;
  }

  const scan = await scanPath(options.path, options);
  const checked = await checkPackages(scan.packages, options);
  const findings = [...scan.findings, ...checked.findings].sort(compareSeverity);
  const summary = summarizeFindings(findings, scan.packages, scan.filesScanned);

  if (options.json) {
    console.log(JSON.stringify({ summary, packages: scan.packages, findings }, null, 2));
  } else {
    renderTextReport(summary, scan.packages, findings, options);
  }

  const threshold = severityRank[options.failOn];
  const shouldFail = findings.some((finding) => severityRank[finding.severity] >= threshold);
  process.exitCode = shouldFail ? 1 : 0;
}

export function parseArgs(argv) {
  const options = {
    ...DEFAULT_OPTIONS,
    ecosystems: new Set(DEFAULT_OPTIONS.ecosystems),
    ignore: new Set(DEFAULT_OPTIONS.ignore)
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else if (arg === "-v" || arg === "--version") {
      options.version = true;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--offline") {
      options.offline = true;
    } else if (arg === "--no-dev") {
      options.includeDev = false;
    } else if (arg === "--ecosystem") {
      options.ecosystems = parseEcosystems(nextValue(argv, ++i, arg));
    } else if (arg.startsWith("--ecosystem=")) {
      options.ecosystems = parseEcosystems(arg.slice("--ecosystem=".length));
    } else if (arg === "--fail-on") {
      options.failOn = normalizeSeverity(nextValue(argv, ++i, arg));
    } else if (arg.startsWith("--fail-on=")) {
      options.failOn = normalizeSeverity(arg.slice("--fail-on=".length));
    } else if (arg === "--new-package-days") {
      options.newPackageDays = parsePositiveInt(nextValue(argv, ++i, arg), arg);
    } else if (arg.startsWith("--new-package-days=")) {
      options.newPackageDays = parsePositiveInt(arg.slice("--new-package-days=".length), "--new-package-days");
    } else if (arg === "--cache") {
      options.cachePath = nextValue(argv, ++i, arg);
    } else if (arg.startsWith("--cache=")) {
      options.cachePath = arg.slice("--cache=".length);
    } else if (arg === "--ignore") {
      for (const item of splitList(nextValue(argv, ++i, arg))) {
        options.ignore.add(item);
      }
    } else if (arg.startsWith("--ignore=")) {
      for (const item of splitList(arg.slice("--ignore=".length))) {
        options.ignore.add(item);
      }
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (options.path === DEFAULT_OPTIONS.path) {
      options.path = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  return options;
}

function renderTextReport(summary, packages, findings, options) {
  console.log("Package Hallucination Guard");
  console.log(`Scanned ${summary.filesScanned} files and found ${packages.length} package references.`);

  if (findings.length === 0) {
    console.log("No package hallucination signals found.");
    return;
  }

  console.log("");
  for (const finding of findings) {
    console.log(formatFinding(finding));
  }

  console.log("");
  console.log(
    `Findings: ${summary.bySeverity.critical} critical, ${summary.bySeverity.high} high, ` +
      `${summary.bySeverity.medium} medium, ${summary.bySeverity.low} low`
  );
  console.log(`Fail threshold: ${options.failOn}`);
}

function parseEcosystems(value) {
  const allowed = new Set(["npm", "pypi"]);
  const ecosystems = new Set(splitList(value));

  for (const ecosystem of ecosystems) {
    if (!allowed.has(ecosystem)) {
      throw new Error(`Unknown ecosystem "${ecosystem}". Expected one of: ${[...allowed].join(", ")}`);
    }
  }

  return ecosystems;
}

function parsePositiveInt(value, flag) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${flag} must be a non-negative integer`);
  }
  return parsed;
}

function splitList(value) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function nextValue(argv, index, flag) {
  const value = argv[index];
  if (!value || value.startsWith("-")) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

function helpText() {
  return `Package Hallucination Guard

Usage:
  phg [path] [options]

Options:
  --ecosystem npm,pypi       Limit ecosystems to scan (default: npm,pypi)
  --json                    Emit machine-readable JSON
  --offline                 Skip registry lookups and only run local heuristics
  --no-dev                  Ignore dev/test dependency groups
  --fail-on <severity>      Exit 1 at severity: low, medium, high, critical (default: high)
  --new-package-days <days> Flag packages first published within N days (default: 30)
  --cache <file>            Reuse registry responses across runs
  --ignore <pkg[,pkg]>      Suppress package names, e.g. npm:left-pad,pypi:django
  -h, --help                Show help
  -v, --version             Show version

Examples:
  phg .
  phg --json --fail-on medium
  phg ./src --ecosystem npm --offline
`;
}
