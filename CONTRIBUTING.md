# Contributing

Thanks for helping improve Package Hallucination Guard.

## Local Setup

```sh
npm install
npm run check
```

## Pull Requests

- Keep changes focused and explain the package-risk signal being added.
- Add tests for scanner, registry, or reporter behavior.
- Avoid adding runtime dependencies unless they materially improve accuracy or maintainability.
- For new package aliases or deprecation rules, include a short source link in the pull request description.

## Reporting False Positives

Open an issue with:

- The package name and ecosystem
- The source that triggered it, such as import, manifest, or install command
- Why the package should be considered safe or ignored

Never paste private package names from a closed-source project unless you are allowed to disclose them.
