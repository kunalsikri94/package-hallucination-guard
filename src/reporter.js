export const severityRank = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4
};

export function normalizeSeverity(value) {
  const normalized = String(value).toLowerCase();
  if (!(normalized in severityRank)) {
    throw new Error(`Unknown severity "${value}". Expected low, medium, high, or critical.`);
  }
  return normalized;
}

export function compareSeverity(a, b) {
  const bySeverity = severityRank[b.severity] - severityRank[a.severity];
  if (bySeverity !== 0) {
    return bySeverity;
  }

  return `${a.ecosystem}:${a.packageName}`.localeCompare(`${b.ecosystem}:${b.packageName}`);
}

export function summarizeFindings(findings, packages, filesScanned) {
  const bySeverity = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0
  };

  for (const finding of findings) {
    bySeverity[finding.severity] += 1;
  }

  return {
    packageReferences: packages.length,
    filesScanned: filesScanned ?? new Set(packages.flatMap((pkg) => pkg.locations.map((location) => location.file))).size,
    findings: findings.length,
    bySeverity
  };
}

export function formatFinding(finding) {
  const location = finding.locations?.[0];
  const where = location ? ` at ${location.file}${location.line ? `:${location.line}` : ""}` : "";
  const suggestion = finding.suggestion ? ` Suggestion: ${finding.suggestion}` : "";
  return `[${finding.severity.toUpperCase()}] ${finding.ecosystem}:${finding.packageName}${where} - ${finding.message}${suggestion}`;
}
