---
"@codelitdev/oauth-server-kit": minor
---

The hosted consent page can show which account is signed in, with a "Use a different account" link that keeps the app's authorization request. It also shows the app's name and the host it returns to, instead of a client ID that is often a long URL.

Turn it on with the new `consent` option of `createOAuthPagesRouter`: `consent: { auth }`. Its optional `accountProblem({ id, email })` replaces Allow with your own message and link, for example when the account has no workspace.

**Product changes for this release**

- None required. Without `consent`, the page is the same as before.
