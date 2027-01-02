# @codelitdev/platform

## 0.25.0

### Patch Changes

- Updated dependencies [2e4b743]
  - @codelitdev/billing@0.25.0

## 0.24.0

### Patch Changes

- 48e9adc: Refresh the disposable email domains list (12730 domains (+980, -2)).
- @codelitdev/billing@0.24.0

## 0.23.0

### Patch Changes

- 808f0ca: Refresh the disposable email domains list (11752 domains (+9, -0)).
- @codelitdev/billing@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [a263019]
  - @codelitdev/billing@0.22.0

## 0.21.0

### Patch Changes

- @codelitdev/billing@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [184c323]
  - @codelitdev/billing@0.20.0

## 0.19.0

### Minor Changes

- 03c8d0d: Add `@codelitdev/platform/email-domains`: `isDisposableEmail`, `isDisposableDomain`, `isFreeEmailDomain`, `isRoleAddress` and `emailDomain`, backed by the disposable-email-domains blocklist (CC0), vendored and refreshed weekly. Moved from SendLit so every product shares one list.
  
  ### Product changes
  
  - SendLit: import these helpers from `@codelitdev/platform/email-domains`, then delete `apps/api/src/abuse/disposable-domains.txt`, `apps/api/scripts/update-disposable-domains.ts` and `.github/workflows/update-disposable-domains.yml`.

### Patch Changes

- @codelitdev/billing@0.19.0

## 0.18.0

### Patch Changes

- @codelitdev/billing@0.18.0

## 0.17.0

### Patch Changes

- @codelitdev/billing@0.17.0

## 0.16.0

### Patch Changes

- @codelitdev/billing@0.16.0

## 0.15.0

### Patch Changes

- @codelitdev/billing@0.15.0

## 0.14.1

### Patch Changes

- @codelitdev/billing@0.14.1

## 0.14.0

### Patch Changes

- @codelitdev/billing@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [9bd9dd6]
  - @codelitdev/billing@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [9c87a66]
  - @codelitdev/billing@0.12.0

## 0.11.0

### Minor Changes

- b20ef9f: Adds custom-domain verification to the root export: `normalizeHostname`, `isApexHostname`, `issueOwnershipToken`, `createDnsResolver` and `createDomainVerification` (`ownershipRecord`, `verifyOwnership`, `verifyRouting`). It keeps the behaviour FrontLit and CourseLit each carry today: the TXT value is the bare token, tokens are 16 hex bytes, CNAME chains are followed with loop protection, and an apex may use CNAME flattening or A records that match a configured set. Lookups go through an injectable resolver that can pin trusted DNS servers and times out after 5 seconds by default. The package now depends on `tldts` for public-suffix handling.
  
  **Product changes for this release**
  
  - FrontLit (`domains/queries.ts`) and CourseLit (`school-hosts.ts`, `school-host.ts`) can replace their copies with this. Apex/`www` pairing and one-domain-per-school stay in the apps.
  - `normalizeHostname` replaces CourseLit's `normalizeCustomHostname`. It also rejects public suffixes and IP literals by default, and `isApexHostname` now uses the public suffix list rather than counting labels.

### Patch Changes

- Updated dependencies [d698e6a]
  - @codelitdev/billing@0.11.0

## 0.10.0

### Patch Changes

- @codelitdev/billing@0.10.0

## 0.9.0

### Minor Changes

- 52a5744: `createBillingActionGrants` takes `recentAuthActions`, the billing actions that need a recent sign-in. The default is every action, as before. Pass only the actions that are hard to undo, such as `["payer_transfer"]`, or `[]` for none.
  
  **Product changes for this release**
  
  - Asking for a fresh sign-in before checkout, a plan change, the portal, or a cancellation stops people mid-purchase without protecting anything: the single-use token already stops replay and CSRF, and the provider confirms the payer. Set `recentAuthActions` to the actions your product treats as sensitive.

### Patch Changes

- @codelitdev/billing@0.9.0

## 0.8.2

### Patch Changes

- @codelitdev/billing@0.8.2

## 0.8.1

### Patch Changes

- @codelitdev/billing@0.8.1

## 0.8.0

### Patch Changes

- @codelitdev/billing@0.8.0

## 0.7.0

### Patch Changes

- @codelitdev/billing@0.7.0

## 0.6.0

### Patch Changes

- @codelitdev/billing@0.6.0

## 0.5.0

### Patch Changes

- @codelitdev/billing@0.5.0

## 0.4.2

### Patch Changes

- @codelitdev/billing@0.4.2

## 0.4.1

### Patch Changes

- b04e522: Declare the optional `@codelitdev/billing` peer as `>=0.4.0`. 0.4.0 published it as `workspace:*`, which npm refuses to install.
- @codelitdev/billing@0.4.1

## 0.4.0

### Minor Changes

- 7b4a9ad: Add `@codelitdev/platform/billing` and `@codelitdev/platform/billing/drizzle` with the adapters products wrote themselves around `@codelitdev/billing` (ADR 0013): single-use action grants stored in Better Auth's `verification` table, AES-256-GCM encryption for stored billing values, a return-URL validator, a maintenance worker runner, a webhook handler for `POST /webhooks/billing/<provider>` (400 for a rejected signature or body, 503 when a verified webhook cannot be stored, so the provider retries), and HTTP mapping for billing errors. `@codelitdev/billing` and `drizzle-orm` are optional peer dependencies; the root export is unchanged.
  
  **Product changes for this release**
  
  - Replace a custom `BillingAuthorizationPort` with `createBillingActionGrants`. Issue a token from an authenticated route, send it with the billing request, and handle `recent_authentication_required`.
  - Replace custom encryption, return-URL checks, maintenance timers, webhook handlers, and billing error mapping with the matching adapters. Existing encrypted values stay readable.

### Patch Changes

- Updated dependencies [7b4a9ad]
- Updated dependencies [7b4a9ad]
- Updated dependencies [7b4a9ad]
- Updated dependencies [7b4a9ad]
- Updated dependencies [7b4a9ad]
- Updated dependencies [7b4a9ad]
  - @codelitdev/billing@0.4.0

## 0.3.0

### Patch Changes

- 8cbb124: `PlatformCredential` has an optional `scopes` field. Authentication adapters set it for `oauth` credentials so products can narrow permissions to the token's granted scopes (ADR 0008).

## 0.2.0

### Minor Changes

- 047058c: `selectHttpCredential` and `selectMcpCredential` now reject an `Authorization` header that is present but is not `Bearer <token>` with a new `{ kind: "malformed" }` selection (error code `unauthenticated`). Previously such a header was ignored, so a request could fall back to a session cookie or API key, contrary to ADR 0001. `Bearer <token> <extra>` is also malformed now. `mcp-server-kit` rejects malformed headers before calling `authenticate`.
  
  **Product changes**
  
  - Code that branches on the selection result must handle `"malformed"` like `"ambiguous"` (return a rejected result with `selected.error`). TypeScript reports the unhandled case where the code reads `selected.credential`.

## 0.1.0

### Patch Changes

- 894896a: Add the version-1 composition kernel: request context, credential kinds, safe errors, IDs, lifecycle, and HTTP/MCP mapping.
