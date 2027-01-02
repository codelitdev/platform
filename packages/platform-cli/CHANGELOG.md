# @codelitdev/platform-cli

## 0.25.0

No changes in this release.

## 0.24.0

No changes in this release.

## 0.23.0

No changes in this release.

## 0.22.0

No changes in this release.

## 0.21.0

### Minor Changes

- e78bb5a: The preset and product template now use Bun 1.5.0 and type-check with
  `bun check` instead of `tsc --noEmit`. Products need Bun 1.5.0 or later.
  They also pin `next` 16.4.5, which fixes seven moderate security advisories
  affecting 16.4.3.

## 0.20.0

No changes in this release.

## 0.19.0

No changes in this release.

## 0.18.0

No changes in this release.

## 0.17.0

No changes in this release.

## 0.16.0

No changes in this release.

## 0.15.0

No changes in this release.

## 0.14.1

No changes in this release.

## 0.14.0

No changes in this release.

## 0.13.0

No changes in this release.

## 0.12.0

No changes in this release.

## 0.11.0

No changes in this release.

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.8.2

### Patch Changes

- 2bc8c62: `doctor` now treats external pins as caret floors, so products can take later patch and minor releases (including security fixes) without failing conformance. The `@modelcontextprotocol/sdk` floor rises to 1.32.1.

## 0.8.1

### Patch Changes

- b7dd97e: The preset and product template now pin `next` 16.4.3 and Bun 1.4.4, the patched releases, so `doctor` no longer fails products that already moved to them. `sync` also records a managed file that was reconciled by hand to the template instead of reporting it as a conflict.
  
  ## Product changes
  
  - Use `next` 16.4.3 and Bun 1.4.4 (`packageManager`, CI `bun-version`, `@types/bun` 1.4.4).
  - Run `bunx @codelitdev/platform-cli@<this version> sync`. If it reports `platform-conformance.yml` as a conflict, make that file match this release's template, then run `sync` again.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.2

No changes in this release.

## 0.4.1

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

### Minor Changes

- 8cbb124: The template enforces OAuth data scopes (ADR 0008). It adds a `data:write` scope, advertises `data:read`, `data:write`, and `offline_access` to MCP clients, carries a token's scopes on its OAuth credential, and narrows tenant permissions to what those scopes allow. Previously a token approved as `data:read` received every permission of the member's role.
  
  **Product changes for this release**
  
  - Add `data:write` to the OAuth provider's `scopes` and `clientRegistrationAllowedScopes`, and advertise `["data:read", "data:write", "offline_access"]` in `createMcpOAuthDiscoveryRoutes`.
  - Set `scopes: resolved.identity.scopes` on the OAuth credential, and keep only the permissions those scopes cover. Reads belong to `data:read`; anything that creates, changes, or deletes belongs to `data:write`.
  - Existing OAuth tokens carry only `data:read`. Users re-authorize their MCP clients once to regain write access.

## 0.2.0

### Minor Changes

- 047058c: Replace versioned `upgrade` with `sync`, bundle the compatibility preset, and update the template.
  
  **CLI**
  
  - `sync` replaces `upgrade`. It re-renders the CLI-managed files from this release's template and refuses to overwrite a file whose hash no longer matches the manifest. Writes need a clean Git worktree; `--dry-run` works in a dirty one.
  - The manifest is `schemaVersion: 2`: it records the product name and slug and the CLI version that last synced, and drops `templateVersion`, `appliedUpgrades`, and `presetVersion`. v1 manifests are migrated on the next `sync`.
  - The compatibility preset ships inside the CLI (`dist/preset.json`). `@codelitdev/platform-preset` is no longer published.
  - External pins now come from the template's exact versions: better-auth 1.7.7, @electric-sql/pglite 0.5.8, drizzle-kit 0.31.10, Next.js 16.3.6, and React 19.2.8.
  - The only managed file is `.github/workflows/platform-conformance.yml`. `tooling/platform/config.ts` and the API README title codemod are removed.
  - The package includes its README.
  
  **Template**
  
  - `platform-conformance.yml` (managed) runs `doctor` with the pinned CLI version, `check:drift`, and the API package's `test:conformance` script. Lint, typecheck, test, and build move to a product-owned `code-quality.yml`.
  - `create` writes a product-owned `.github/dependabot.yml` that groups `@codelitdev/*` updates into one pull request per release.
  - The Better Auth schema is regenerated for 1.7.7, which drops `account.issuer`.
  - `.env.example` points at the Postgres service in `docker-compose.yml`.
  - Removed leftover reference-product branding, the unused `logger.ts`, and the duplicate root `generate:check` script.
  
  **Product changes for this release**
  
  - Add a `test:conformance` script to the API package that runs the product's `@codelitdev/platform-conformance` suites. The conformance workflow fails without it.
  - `sync` removes test, typecheck, and build from the managed workflow. If no other workflow runs them, copy `templates/saas-product/.github/workflows/code-quality.yml`.
  - Upgrade to the new external pins, including Next.js 16, or `doctor` fails.
  - Add a migration that drops or relaxes `account.issuer` before running Better Auth 1.7.7.
  - Handle the new `"malformed"` credential selection from `@codelitdev/platform` (see its release notes).

### Patch Changes

- 93b95f7: Derive generated product names from the destination directory basename so absolute and nested paths produce valid workspace scopes, and keep generated Next.js configuration stable after its first production build.

## 0.1.0

### Patch Changes

- 894896a: Add platform-cli create, doctor, and upgrade with managed-hash and codemod fixtures.
- Updated dependencies [894896a]
  - @codelitdev/platform-preset@0.1.0
