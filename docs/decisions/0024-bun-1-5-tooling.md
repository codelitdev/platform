# ADR 0024: Bun 1.5 tooling

Status: accepted  
Date: 2026-12-26

## Context

Bun 1.5 ships a type checker, linter, formatter and recursive publishing that
overlap with tools this repository installs separately.

## Decision

- Bun 1.5.0 is the minimum for this repository and the product template.
- `bun check` replaces `tsc --noEmit`. `tsc` and `tsup` still emit the
  published packages, so `typescript` stays installed.
- `bun build` replaces the direct `esbuild` use in the design system's check.
- Biome stays. `bun lint` and `bun fmt` do not read `biome.json`, reformat
  existing files, and leave accessibility rules off by default.
- Changesets and `npm publish` stay. `bun publish` cannot generate the
  provenance that ADR 0007 requires, so ADR 0015's range rewrite stays too.

## Consequences

- `bun check` follows TypeScript 7.1 while packages are emitted with 5.9, so
  the two can disagree. The package build still fails on a 5.9 error.
- Inside a package that has its own `check` script, `bun check` runs that
  script. Use `bun check --no-script` there.
- Revisit publishing when Bun supports provenance and trusted publishing.
