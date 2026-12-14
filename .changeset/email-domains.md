---
"@codelitdev/platform": minor
---

Add `@codelitdev/platform/email-domains`: `isDisposableEmail`, `isDisposableDomain`, `isFreeEmailDomain`, `isRoleAddress` and `emailDomain`, backed by the disposable-email-domains blocklist (CC0), vendored and refreshed weekly. Moved from SendLit so every product shares one list.

### Product changes

- SendLit: import these helpers from `@codelitdev/platform/email-domains`, then delete `apps/api/src/abuse/disposable-domains.txt`, `apps/api/scripts/update-disposable-domains.ts` and `.github/workflows/update-disposable-domains.yml`.
