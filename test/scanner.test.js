import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { scanPath } from "../src/scanner.js";

test("scans npm manifests, imports, and install commands", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "phg-"));
  await writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({
      dependencies: { react: "^18.0.0" },
      devDependencies: { "fake-dev-only": "1.0.0" }
    })
  );
  await writeFile(
    path.join(dir, "index.js"),
    "import express from 'express';\nconst chalk = require('chalk/source');\n"
  );
  await writeFile(path.join(dir, "README.md"), "npm install left-pad\n");

  const result = await scanPath(dir, { ecosystems: new Set(["npm"]), includeDev: true, ignore: new Set() });
  const names = result.packages.map((pkg) => `${pkg.ecosystem}:${pkg.name}`).sort();

  assert.deepEqual(names, [
    "npm:chalk",
    "npm:express",
    "npm:fake-dev-only",
    "npm:left-pad",
    "npm:react"
  ]);
});

test("maps common Python import names to installable packages", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "phg-"));
  await writeFile(path.join(dir, "app.py"), "import bs4\nfrom PIL import Image\nimport json\n");

  const result = await scanPath(dir, { ecosystems: new Set(["pypi"]), includeDev: true, ignore: new Set() });
  const names = result.packages.map((pkg) => `${pkg.ecosystem}:${pkg.name}`).sort();

  assert.deepEqual(names, ["pypi:beautifulsoup4", "pypi:pillow"]);
  assert.equal(result.findings.filter((finding) => finding.code === "import-alias").length, 2);
});

test("respects ignored package names", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "phg-"));
  await writeFile(path.join(dir, "index.js"), "import hallucinated from 'totally-made-up-package';\n");

  const result = await scanPath(dir, {
    ecosystems: new Set(["npm"]),
    includeDev: true,
    ignore: new Set(["npm:totally-made-up-package"])
  });

  assert.deepEqual(result.packages, []);
});

test("ignores local project names and reads pyproject dependencies narrowly", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "phg-"));
  await writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({
      name: "local-tool",
      dependencies: { commander: "^12.0.0" }
    })
  );
  await writeFile(path.join(dir, "README.md"), "npm install local-tool\n");
  await writeFile(
    path.join(dir, "pyproject.toml"),
    `[project]
name = "local-python-tool"
version = "0.1.0"
dependencies = [
  "requests>=2",
]

[project.optional-dependencies]
test = ["pytest"]
`
  );

  const result = await scanPath(dir, {
    ecosystems: new Set(["npm", "pypi"]),
    includeDev: true,
    ignore: new Set()
  });
  const names = result.packages.map((pkg) => `${pkg.ecosystem}:${pkg.name}`).sort();

  assert.deepEqual(names, ["npm:commander", "pypi:pytest", "pypi:requests"]);
});
