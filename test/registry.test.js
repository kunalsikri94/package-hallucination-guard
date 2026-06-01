import test from "node:test";
import assert from "node:assert/strict";
import { checkPackages } from "../src/registry.js";

test("reports missing packages from registry metadata", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    status: 404,
    json: async () => ({})
  });

  try {
    const result = await checkPackages(
      [
        {
          ecosystem: "npm",
          name: "not-real",
          locations: [{ file: "package.json", line: 2, source: "manifest" }]
        }
      ],
      {}
    );

    assert.equal(result.findings[0].code, "missing-package");
    assert.equal(result.findings[0].severity, "high");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("reports deprecated npm latest releases", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      "dist-tags": { latest: "1.0.0" },
      time: { created: "2020-01-01T00:00:00.000Z", "1.0.0": "2020-01-01T00:00:00.000Z" },
      versions: {
        "1.0.0": {
          deprecated: "renamed to better-package"
        }
      }
    })
  });

  try {
    const result = await checkPackages(
      [
        {
          ecosystem: "npm",
          name: "old-package",
          locations: [{ file: "package.json", line: 2, source: "manifest" }]
        }
      ],
      { newPackageDays: 30 }
    );

    assert.equal(result.findings[0].code, "deprecated");
    assert.match(result.findings[0].suggestion, /better-package/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("reports suspiciously new packages", async () => {
  const originalFetch = globalThis.fetch;
  const now = new Date();
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      "dist-tags": { latest: "0.0.1" },
      time: {
        created: now.toISOString(),
        "0.0.1": now.toISOString()
      },
      versions: {
        "0.0.1": {}
      }
    })
  });

  try {
    const result = await checkPackages(
      [
        {
          ecosystem: "npm",
          name: "brand-new",
          locations: [{ file: "index.js", line: 1, source: "import" }]
        }
      ],
      { newPackageDays: 30 }
    );

    assert.equal(result.findings[0].code, "suspiciously-new");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
