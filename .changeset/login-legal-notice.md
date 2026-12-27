---
"@codelitdev/oauth-server-kit": minor
---

Show a terms and privacy notice on the hosted sign-in pages.

`createOAuthPagesRouter` accepts optional `termsUrl` and `privacyUrl`. `/login` and `/oauth/login` then show "By continuing, you agree to our Terms of Service and acknowledge our Privacy Policy.", linking only to the ones set. Without either, the pages are unchanged.
