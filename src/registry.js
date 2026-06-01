import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { knownRenamedPackages } from "./signals.js";

const REGISTRY_ENDPOINTS = {
  npm: "https://registry.npmjs.org",
  pypi: "https://pypi.org/pypi"
};

export async function checkPackages(packages, options = {}) {
  const cache = await loadCache(options.cachePath);
  const findings = [];

  if (options.offline) {
    return { findings };
  }

  for (const pkg of packages) {
    let result;
    try {
      result = pkg.ecosystem === "npm" ? await checkNpmPackage(pkg, options, cache) : await checkPyPiPackage(pkg, options, cache);
    } catch (error) {
      findings.push({
        severity: "low",
        code: "registry-error",
        ecosystem: pkg.ecosystem,
        packageName: pkg.name,
        message: `Could not check registry metadata: ${error.message}`,
        locations: pkg.locations
      });
      continue;
    }

    findings.push(...result);
  }

  await saveCache(options.cachePath, cache);
  return { findings };
}

async function checkNpmPackage(pkg, options, cache) {
  const metadata = await fetchJsonCached(cache, `npm:${pkg.name}`, `${REGISTRY_ENDPOINTS.npm}/${encodeURIComponent(pkg.name).replace("%2F", "/")}`);

  if (metadata.status === 404) {
    return [missingFinding(pkg)];
  }

  const findings = [];
  const latestTag = metadata.body["dist-tags"]?.latest;
  const latest = latestTag ? metadata.body.versions?.[latestTag] : undefined;
  const created = metadata.body.time?.created;
  const latestPublished = latestTag ? metadata.body.time?.[latestTag] : undefined;

  if (latest?.deprecated) {
    findings.push({
      severity: "medium",
      code: "deprecated",
      ecosystem: "npm",
      packageName: pkg.name,
      message: `Latest npm release is deprecated: ${latest.deprecated}`,
      suggestion: extractReplacement(latest.deprecated),
      locations: pkg.locations
    });
  }

  findings.push(...newnessFindings(pkg, created, latestPublished, options));
  return dedupeWithKnownSignals(pkg, findings);
}

async function checkPyPiPackage(pkg, options, cache) {
  const metadata = await fetchJsonCached(cache, `pypi:${pkg.name}`, `${REGISTRY_ENDPOINTS.pypi}/${encodeURIComponent(pkg.name)}/json`);

  if (metadata.status === 404) {
    return [missingFinding(pkg)];
  }

  const findings = [];
  const info = metadata.body.info || {};
  const releases = metadata.body.releases || {};
  const uploadTimes = Object.values(releases)
    .flat()
    .map((file) => file.upload_time_iso_8601 || file.upload_time)
    .filter(Boolean)
    .sort();
  const created = uploadTimes[0];
  const latestPublished = uploadTimes.at(-1);

  if (info.yanked) {
    findings.push({
      severity: "medium",
      code: "yanked",
      ecosystem: "pypi",
      packageName: pkg.name,
      message: `PyPI project is yanked${info.yanked_reason ? `: ${info.yanked_reason}` : "."}`,
      locations: pkg.locations
    });
  }

  if ((info.classifiers || []).includes("Development Status :: 7 - Inactive")) {
    findings.push({
      severity: "low",
      code: "inactive",
      ecosystem: "pypi",
      packageName: pkg.name,
      message: "PyPI project is marked inactive.",
      locations: pkg.locations
    });
  }

  findings.push(...newnessFindings(pkg, created, latestPublished, options));
  return dedupeWithKnownSignals(pkg, findings);
}

function newnessFindings(pkg, created, latestPublished, options) {
  const days = options.newPackageDays ?? 30;
  if (!days || !created) {
    return [];
  }

  const createdAt = new Date(created);
  if (Number.isNaN(createdAt.valueOf())) {
    return [];
  }

  const ageDays = (Date.now() - createdAt.valueOf()) / 86_400_000;
  if (ageDays > days) {
    return [];
  }

  const published = latestPublished ? ` Latest release: ${latestPublished}.` : "";
  return [
    {
      severity: "medium",
      code: "suspiciously-new",
      ecosystem: pkg.ecosystem,
      packageName: pkg.name,
      message: `Package was first published ${Math.max(0, Math.floor(ageDays))} days ago.${published}`,
      suggestion: "Review publisher, repository, download history, and whether the package name is a typo.",
      locations: pkg.locations
    }
  ];
}

function missingFinding(pkg) {
  return {
    severity: "high",
    code: "missing-package",
    ecosystem: pkg.ecosystem,
    packageName: pkg.name,
    message: "Package was not found in the public registry.",
    suggestion: "Check for a typo, private package, renamed package, or hallucinated dependency.",
    locations: pkg.locations
  };
}

function dedupeWithKnownSignals(pkg, findings) {
  const known = knownRenamedPackages.get(`${pkg.ecosystem}:${pkg.name}`);
  if (!known) {
    return findings;
  }

  return findings.filter((finding) => finding.code !== "suspiciously-new");
}

async function fetchJsonCached(cache, key, url) {
  const cached = cache.entries[key];
  if (cached && Date.now() - cached.savedAt < 24 * 60 * 60 * 1000) {
    return cached.value;
  }

  const response = await fetch(url, {
    headers: {
      accept: "application/json",
      "user-agent": "package-hallucination-guard"
    }
  });

  const value = {
    status: response.status,
    body: response.status === 404 ? undefined : await response.json()
  };

  cache.entries[key] = {
    savedAt: Date.now(),
    value
  };

  return value;
}

async function loadCache(cachePath) {
  if (!cachePath) {
    return { entries: {} };
  }

  try {
    return JSON.parse(await readFile(cachePath, "utf8"));
  } catch {
    return { entries: {} };
  }
}

async function saveCache(cachePath, cache) {
  if (!cachePath) {
    return;
  }

  await mkdir(path.dirname(path.resolve(cachePath)), { recursive: true });
  await writeFile(cachePath, JSON.stringify(cache, null, 2));
}

function extractReplacement(message) {
  const match = message.match(/\b(?:use|renamed to|moved to|replaced by)\s+(@?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?)/i);
  return match ? `Consider ${match[1]}.` : undefined;
}
