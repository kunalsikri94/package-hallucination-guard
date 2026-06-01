import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { builtinModules } from "node:module";
import { knownImportAliases, knownRenamedPackages } from "./signals.js";

const DEFAULT_IGNORES = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
  ".turbo"
]);

const TEXT_EXTENSIONS = new Set([
  ".cjs",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".mts",
  ".py",
  ".pyi",
  ".ts",
  ".tsx",
  ".txt",
  ".md",
  ".mdx",
  ".rst",
  ".sh",
  ".bash",
  ".zsh",
  ".fish",
  ".yml",
  ".yaml",
  ".toml",
  ".json"
]);

const MANIFESTS = new Set([
  "package.json",
  "requirements.txt",
  "requirements-dev.txt",
  "requirements-test.txt",
  "pyproject.toml",
  "setup.py",
  "setup.cfg"
]);

const npmBuiltins = new Set(
  builtinModules.flatMap((mod) => [mod, `node:${mod}`]).concat(["node:test", "bun:test", "vitest", "jest"])
);

export async function scanPath(rootPath, options = {}) {
  const root = path.resolve(rootPath || ".");
  const packages = new Map();
  const findings = [];
  const files = await collectFiles(root);
  const scanOptions = {
    ...options,
    localPackages: await collectLocalPackageNames(files)
  };

  for (const file of files) {
    const relativeFile = path.relative(root, file) || path.basename(file);
    const content = await readFile(file, "utf8");
    const basename = path.basename(file);
    const ext = path.extname(file);

    if (basename === "package.json" && scanOptions.ecosystems?.has("npm") !== false) {
      scanPackageJson(content, relativeFile, packages, scanOptions);
    }

    if (isPythonManifest(basename) && scanOptions.ecosystems?.has("pypi") !== false) {
      scanPythonManifest(content, relativeFile, basename, packages, scanOptions);
    }

    if (isJavaScriptFile(ext) && scanOptions.ecosystems?.has("npm") !== false) {
      scanJavaScriptImports(content, relativeFile, packages, scanOptions);
    }

    if (isPythonFile(ext) && scanOptions.ecosystems?.has("pypi") !== false) {
      scanPythonImports(content, relativeFile, packages, findings, scanOptions);
    }

    if (isInstallCommandFile(ext, basename)) {
      scanInstallCommands(content, relativeFile, packages, scanOptions);
    }
  }

  for (const pkg of packages.values()) {
    const renamed = knownRenamedPackages.get(`${pkg.ecosystem}:${pkg.name}`);
    if (renamed) {
      findings.push({
        severity: "medium",
        code: "known-renamed",
        ecosystem: pkg.ecosystem,
        packageName: pkg.name,
        message: `${pkg.name} is commonly replaced by ${renamed.replacement}.`,
        suggestion: renamed.note || `Use ${renamed.replacement}.`,
        locations: pkg.locations
      });
    }
  }

  return {
    packages: [...packages.values()].sort((a, b) => `${a.ecosystem}:${a.name}`.localeCompare(`${b.ecosystem}:${b.name}`)),
    findings,
    filesScanned: files.length
  };
}

async function collectFiles(root) {
  const rootInfo = await stat(root);
  if (rootInfo.isFile()) {
    return [root];
  }

  const files = [];
  await walk(root, files);
  return files;
}

async function walk(dir, files) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (DEFAULT_IGNORES.has(entry.name)) {
      continue;
    }

    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(fullPath, files);
    } else if (entry.isFile() && shouldReadFile(fullPath)) {
      files.push(fullPath);
    }
  }
}

function shouldReadFile(file) {
  const basename = path.basename(file);
  return MANIFESTS.has(basename) || TEXT_EXTENSIONS.has(path.extname(file));
}

async function collectLocalPackageNames(files) {
  const localPackages = new Set();

  for (const file of files) {
    const basename = path.basename(file);
    if (basename !== "package.json" && basename !== "pyproject.toml") {
      continue;
    }

    const content = await readFile(file, "utf8");
    if (basename === "package.json") {
      try {
        const json = JSON.parse(content);
        if (json.name) {
          localPackages.add(`npm:${json.name}`);
        }
      } catch {
        continue;
      }
    } else {
      const name = pyprojectProjectName(content);
      if (name) {
        localPackages.add(`pypi:${normalizePyPiName(name)}`);
      }
    }
  }

  return localPackages;
}

function scanPackageJson(content, file, packages, options) {
  let json;
  try {
    json = JSON.parse(content);
  } catch {
    return;
  }

  const groups = ["dependencies", "optionalDependencies", "peerDependencies"];
  if (options.includeDev !== false) {
    groups.push("devDependencies");
  }

  for (const group of groups) {
    for (const name of Object.keys(json[group] || {})) {
      addPackage(packages, {
        ecosystem: "npm",
        name,
        source: "manifest",
        file,
        line: findLine(content, `"${name}"`)
      }, options);
    }
  }
}

function scanPythonManifest(content, file, basename, packages, options) {
  if (basename.startsWith("requirements")) {
    scanRequirements(content, file, packages, options);
  } else if (basename === "pyproject.toml") {
    scanPyproject(content, file, packages, options);
  } else {
    scanSetupFile(content, file, packages, options);
  }
}

function scanRequirements(content, file, packages, options) {
  const lines = content.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line || line.startsWith("#") || line.startsWith("-")) {
      continue;
    }

    const match = line.match(/^([A-Za-z0-9_.-]+)/);
    if (match) {
      addPackage(packages, {
        ecosystem: "pypi",
        name: normalizePyPiName(match[1]),
        source: "manifest",
        file,
        line: index + 1
      }, options);
    }
  }
}

function scanPyproject(content, file, packages, options) {
  const lines = content.split(/\r?\n/);
  let sectionName = "";
  let groupAllowed = true;
  let activeArray = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    const section = line.match(/^\[([^\]]+)\]/);
    if (section) {
      sectionName = section[1];
      groupAllowed = options.includeDev !== false || !/dev|test|lint/.test(sectionName);
      activeArray = false;
      continue;
    }

    if (!sectionName || !groupAllowed || line.startsWith("#")) {
      continue;
    }

    if (sectionName === "project") {
      if (/^dependencies\s*=/.test(line)) {
        activeArray = line.includes("[") && !line.includes("]");
        addQuotedPyPiSpecs(line, file, index + 1, packages, options);
        continue;
      }

      if (activeArray) {
        addQuotedPyPiSpecs(line, file, index + 1, packages, options);
        activeArray = !line.includes("]");
      }
    } else if (sectionName === "project.optional-dependencies") {
      if (/^[A-Za-z0-9_.-]+\s*=/.test(line) || activeArray) {
        activeArray = (activeArray || line.includes("[")) && !line.includes("]");
        addQuotedPyPiSpecs(line, file, index + 1, packages, options);
      }
    } else if (sectionName === "tool.poetry.dependencies" || sectionName.startsWith("tool.poetry.group.")) {
      const dependency = line.match(/^([A-Za-z0-9_.-]+)\s*=/);
      if (dependency && dependency[1].toLowerCase() !== "python") {
        addPackage(packages, {
          ecosystem: "pypi",
          name: normalizePyPiName(dependency[1]),
          source: "manifest",
          file,
          line: index + 1
        }, options);
      }
    }
  }
}

function addQuotedPyPiSpecs(line, file, lineNumber, packages, options) {
  const quoted = [...line.matchAll(/["']([A-Za-z][A-Za-z0-9_.-]*)(?:\[[^\]]+\])?(?:[<>=!~ ].*)?["']/g)];
  for (const match of quoted) {
    addPackage(packages, {
      ecosystem: "pypi",
      name: normalizePyPiName(match[1]),
      source: "manifest",
      file,
      line: lineNumber
    }, options);
  }
}

function pyprojectProjectName(content) {
  const lines = content.split(/\r?\n/);
  let inProject = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const section = line.match(/^\[([^\]]+)\]/);
    if (section) {
      inProject = section[1] === "project" || section[1] === "tool.poetry";
      continue;
    }

    if (!inProject || line.startsWith("#")) {
      continue;
    }

    const name = line.match(/^name\s*=\s*["']([^"']+)["']/);
    if (name) {
      return name[1];
    }
  }

  return undefined;
}

function scanSetupFile(content, file, packages, options) {
  const quotedSpecs = content.matchAll(/["']([A-Za-z0-9_.-]+)(?:\[[^\]]+\])?(?:[<>=!~ ].*)?["']/g);
  for (const match of quotedSpecs) {
    addPackage(packages, {
      ecosystem: "pypi",
      name: normalizePyPiName(match[1]),
      source: "manifest",
      file,
      line: findLine(content, match[0])
    }, options);
  }
}

function scanJavaScriptImports(content, file, packages, options) {
  const codeMask = javascriptCodeMask(content);
  const patterns = [
    /\bimport\s+(?:[^"'()]*?\s+from\s+)?["']([^"'./][^"']*)["']/g,
    /\bexport\s+[^"'()]*?\s+from\s+["']([^"'./][^"']*)["']/g,
    /\brequire\s*\(\s*["']([^"'./][^"']*)["']\s*\)/g,
    /\bimport\s*\(\s*["']([^"'./][^"']*)["']\s*\)/g
  ];

  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      if (!codeMask[match.index || 0]) {
        continue;
      }

      const name = npmPackageName(match[1]);
      if (!name || npmBuiltins.has(name)) {
        continue;
      }

      addPackage(packages, {
        ecosystem: "npm",
        name,
        source: "import",
        file,
        line: findLine(content, match[0])
      }, options);
    }
  }
}

function scanPythonImports(content, file, packages, findings, options) {
  const stripped = stripPythonCommentsAndStrings(content);
  const patterns = [
    /^\s*import\s+([A-Za-z_][\w.]*)/gm,
    /^\s*from\s+([A-Za-z_][\w.]*)\s+import\b/gm
  ];

  for (const pattern of patterns) {
    for (const match of stripped.matchAll(pattern)) {
      const moduleName = match[1].split(".")[0];
      if (isLikelyLocalOrBuiltinPython(moduleName)) {
        continue;
      }

      const alias = knownImportAliases.get(moduleName);
      const packageName = alias?.packageName || normalizePyPiName(moduleName);

      addPackage(packages, {
        ecosystem: "pypi",
        name: packageName,
        importName: moduleName,
        source: "import",
        file,
        line: lineForIndex(content, match.index || 0)
      }, options);

      if (alias?.note) {
        findings.push({
          severity: "low",
          code: "import-alias",
          ecosystem: "pypi",
          packageName,
          message: `Python import "${moduleName}" is provided by PyPI package "${packageName}".`,
          suggestion: alias.note,
          locations: [
            {
              file,
              line: lineForIndex(content, match.index || 0),
              source: "import"
            }
          ]
        });
      }
    }
  }
}

function scanInstallCommands(content, file, packages, options) {
  const lines = content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (options.ecosystems?.has("npm") !== false) {
      for (const name of parseNpmInstallLine(line)) {
        addPackage(packages, {
          ecosystem: "npm",
          name,
          source: "install-command",
          file,
          line: index + 1
        }, options);
      }
    }

    if (options.ecosystems?.has("pypi") !== false) {
      for (const name of parsePipInstallLine(line)) {
        addPackage(packages, {
          ecosystem: "pypi",
          name,
          source: "install-command",
          file,
          line: index + 1
        }, options);
      }
    }
  }
}

function parseNpmInstallLine(line) {
  const match = line.match(/\b(?:npm\s+(?:i|install)|pnpm\s+add|yarn\s+add|bun\s+add)\s+([^#;&|]+)/);
  if (!match) {
    return [];
  }

  return shellWords(match[1])
    .filter((word) => !word.startsWith("-") && !word.includes("="))
    .map((word) => word.replace(/,$/, ""))
    .map((word) => npmPackageName(word))
    .filter(Boolean);
}

function parsePipInstallLine(line) {
  const match = line.match(/\b(?:pip(?:3)?|python\s+-m\s+pip)\s+install\s+([^#;&|]+)/);
  if (!match) {
    return [];
  }

  return shellWords(match[1])
    .filter((word) => !word.startsWith("-") && !word.includes("="))
    .map((word) => word.replace(/,$/, ""))
    .map((word) => {
      const spec = word.match(/^([A-Za-z0-9_.-]+)/);
      return spec ? normalizePyPiName(spec[1]) : undefined;
    })
    .filter(Boolean);
}

function shellWords(value) {
  return value
    .replace(/[`"'\\]/g, "")
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean);
}

function addPackage(packages, reference, options) {
  if (isIgnored(reference.ecosystem, reference.name, options.ignore, options.localPackages)) {
    return;
  }

  const key = `${reference.ecosystem}:${reference.name}`;
  const existing = packages.get(key);
  const location = {
    file: reference.file,
    line: reference.line,
    source: reference.source
  };

  if (existing) {
    existing.locations.push(location);
    existing.sources = [...new Set([...existing.sources, reference.source])];
    if (reference.importName) {
      existing.importNames = [...new Set([...(existing.importNames || []), reference.importName])];
    }
    return;
  }

  packages.set(key, {
    ecosystem: reference.ecosystem,
    name: reference.name,
    importNames: reference.importName ? [reference.importName] : [],
    sources: [reference.source],
    locations: [location]
  });
}

function isIgnored(ecosystem, name, ignore = new Set(), localPackages = new Set()) {
  return ignore.has(name) || ignore.has(`${ecosystem}:${name}`) || localPackages.has(`${ecosystem}:${name}`);
}

function npmPackageName(specifier) {
  if (!specifier || specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("#")) {
    return undefined;
  }

  if (/^(?:node:|https?:|git\+|file:)/.test(specifier)) {
    return undefined;
  }

  const cleaned = specifier.replace(/^npm:/, "");
  if (cleaned.startsWith("@")) {
    const match = cleaned.match(/^(@[^/]+\/[^@/]+)/);
    return match ? match[1] : undefined;
  }

  return cleaned.split("/")[0].split("@")[0];
}

function normalizePyPiName(name) {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

function isJavaScriptFile(ext) {
  return [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"].includes(ext);
}

function isPythonFile(ext) {
  return [".py", ".pyi"].includes(ext);
}

function isPythonManifest(basename) {
  return basename.startsWith("requirements") || ["pyproject.toml", "setup.py", "setup.cfg"].includes(basename);
}

function isTextFile(ext, basename) {
  return TEXT_EXTENSIONS.has(ext) || MANIFESTS.has(basename);
}

function isInstallCommandFile(ext, basename) {
  if (!isTextFile(ext, basename)) {
    return false;
  }

  return ![".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".py", ".pyi", ".ts", ".tsx"].includes(ext);
}

function findLine(content, needle) {
  const index = content.indexOf(needle);
  return index === -1 ? undefined : lineForIndex(content, index);
}

function lineForIndex(content, index) {
  return content.slice(0, index).split(/\r?\n/).length;
}

function stripPythonCommentsAndStrings(content) {
  return content
    .replace(/"""[\s\S]*?"""/g, "")
    .replace(/'''[\s\S]*?'''/g, "")
    .replace(/#.*$/gm, "");
}

function javascriptCodeMask(content) {
  const mask = new Uint8Array(content.length).fill(1);
  let i = 0;

  while (i < content.length) {
    const char = content[i];
    const next = content[i + 1];

    if (char === "/" && next === "/") {
      const start = i;
      i += 2;
      while (i < content.length && content[i] !== "\n") {
        i += 1;
      }
      mask.fill(0, start, i);
      continue;
    }

    if (char === "/" && next === "*") {
      const start = i;
      i += 2;
      while (i < content.length && !(content[i] === "*" && content[i + 1] === "/")) {
        i += 1;
      }
      i = Math.min(content.length, i + 2);
      mask.fill(0, start, i);
      continue;
    }

    if (char === "'" || char === "\"" || char === "`") {
      const quote = char;
      const start = i;
      i += 1;
      while (i < content.length) {
        if (content[i] === "\\") {
          i += 2;
          continue;
        }
        if (content[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      mask.fill(0, start, i);
      continue;
    }

    i += 1;
  }

  return mask;
}

function isLikelyLocalOrBuiltinPython(moduleName) {
  return PYTHON_STDLIB.has(moduleName) || moduleName.startsWith("_");
}

const PYTHON_STDLIB = new Set([
  "abc",
  "argparse",
  "array",
  "asyncio",
  "base64",
  "collections",
  "concurrent",
  "contextlib",
  "csv",
  "dataclasses",
  "datetime",
  "decimal",
  "email",
  "enum",
  "functools",
  "glob",
  "hashlib",
  "heapq",
  "http",
  "importlib",
  "inspect",
  "io",
  "itertools",
  "json",
  "logging",
  "math",
  "multiprocessing",
  "os",
  "pathlib",
  "pickle",
  "platform",
  "queue",
  "random",
  "re",
  "shlex",
  "shutil",
  "signal",
  "socket",
  "sqlite3",
  "statistics",
  "string",
  "subprocess",
  "sys",
  "tempfile",
  "threading",
  "time",
  "traceback",
  "typing",
  "unittest",
  "urllib",
  "uuid",
  "venv",
  "warnings",
  "weakref",
  "xml",
  "zipfile"
]);
