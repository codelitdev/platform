---
"@codelitdev/oauth-server-kit": minor
---

The hosted pages now handle a social sign-in that fails or is cancelled. On `/oauth/login` the person used to land on Better Auth's bare error page and lose the app's authorization request. They now return to the login page, which says what happened and resumes the same request on another attempt. `/login` already returned to itself but showed no message; now it does.

`createOAuthPagesRouter` takes an optional `signInErrorMessage(code)` to word an error code for your product.

**Product changes for this release**

- None required. Remove any hook of your own that sets `errorCallbackURL` for sign-ins from the hosted page: it would override the page's.
