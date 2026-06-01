# Package Hallucination Guard

Package Hallucination Guard (`phg`) is a CLI that scans a repository for package names created by imports, manifests, and install commands, then checks public registries for hallucination signals.

It currently supports npm and PyPI.

## What It Detects

- Packages that do not exist in the public npm or PyPI registry
- Deprecated npm packages and yanked or inactive PyPI projects
- Common renamed/replaced packages such as `node-sass` -> `sass`
- Suspiciously new packages, which are useful to review for typosquatting and supply-chain risk
- Common Python import-to-package aliases such as `import bs4` -> `beautifulsoup4`

## Install

```sh
npm install -g package-hallucination-guard
```

Or run without installing:

```sh
npx package-hallucination-guard .
```

## Usage

```sh
phg .
phg --json --fail-on medium
phg ./src --ecosystem npm
phg --offline
```

By default, `phg` exits with code `1` when it finds a `high` or `critical` severity issue. Missing public packages are `high`, suspiciously new packages are `medium`, and alias hints are `low`.

## Options

```text
--ecosystem npm,pypi       Limit ecosystems to scan
--json                    Emit machine-readable JSON
--offline                 Skip registry lookups and only run local heuristics
--no-dev                  Ignore dev/test dependency groups
--fail-on <severity>      Exit 1 at severity: low, medium, high, critical
--new-package-days <days> Flag packages first published within N days
--cache <file>            Reuse registry responses across runs
--ignore <pkg[,pkg]>      Suppress package names, e.g. npm:left-pad,pypi:django
```

## CI Example

```yaml
name: Package Hallucination Guard

on:
  pull_request:
  push:
    branches: [main]

jobs:
  phg:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npx package-hallucination-guard . --fail-on high
```

## Scope

This tool is intentionally conservative. A missing package may be private, internal, or generated; use `--ignore` when that is expected. Registry metadata also changes over time, so treat the output as a review queue rather than a complete supply-chain verdict.

## Development

```sh
npm install
npm test
npm run check
```

The project has no runtime dependencies and requires Node.js 18 or newer.

## Contributing

Community contributions are welcome, especially:

- More registry ecosystems
- Better package/import aliases
- Additional deprecated or renamed package signals
- SARIF and GitHub annotation output
- Lower-noise parsers for large monorepos

Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.
