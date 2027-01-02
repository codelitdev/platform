# @codelitdev/oauth-server-kit

## 0.25.0

No changes in this release.

## 0.24.0

### Minor Changes

- 3660998: The hosted consent page can show which account is signed in, with a "Use a different account" link that keeps the app's authorization request. It also shows the app's name and the host it returns to, instead of a client ID that is often a long URL.
  
  Turn it on with the new `consent` option of `createOAuthPagesRouter`: `consent: { auth }`. Its optional `accountProblem({ id, email })` replaces Allow with your own message and link, for example when the account has no workspace.
  
  **Product changes for this release**
  
  - None required. Without `consent`, the page is the same as before.

## 0.23.0

### Minor Changes

- b50bc5c: Show a terms and privacy notice on the hosted sign-in pages.
  
  `createOAuthPagesRouter` accepts optional `termsUrl` and `privacyUrl`. `/login` and `/oauth/login` then show "By continuing, you agree to our Terms of Service and acknowledge our Privacy Policy.", linking only to the ones set. Without either, the pages are unchanged.
- 7caf4ad: The hosted pages now handle a social sign-in that fails or is cancelled. On `/oauth/login` the person used to land on Better Auth's bare error page and lose the app's authorization request. They now return to the login page, which says what happened and resumes the same request on another attempt. `/login` already returned to itself but showed no message; now it does.
  
  `createOAuthPagesRouter` takes an optional `signInErrorMessage(code)` to word an error code for your product.
  
  **Product changes for this release**
  
  - None required. Remove any hook of your own that sets `errorCallbackURL` for sign-ins from the hosted page: it would override the page's.

## 0.22.0

No changes in this release.

## 0.21.0

No changes in this release.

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

### Patch Changes

- 4d293cf: The hosted login page keeps the email button disabled until Turnstile returns a token, and disables it again when the token expires, the widget errors, or it resets after a send. Before, the button could be pressed while the check was still running, which showed "Complete the security check, then try again."
  
  The hosted pages also fit phone screens: on narrow screens the page and card padding shrink so the Turnstile widget (at least 300px wide) no longer pushes the card past the screen edge, and inputs use 16px text so iOS doesn't zoom in when they get focus.

## 0.14.0

No changes in this release.

## 0.13.0

No changes in this release.

## 0.12.0

No changes in this release.

## 0.11.0

No changes in this release.

## 0.10.0

### Minor Changes

- 15e6f2c: Add hardened Better Auth defaults. `@codelitdev/oauth-server-kit/better-auth` exports `secureCookieOptions` (`__Host-` session cookies over https, `__Secure-` with cross-subdomain cookies, plain over http, optional client-IP header), `sessionCookieName`, `secureSessionOptions` (no session cookie cache), `secureEmailAndPasswordOptions` (password sign-up off; opting in also requires a verified email before sign-in) and `isRecentlyAuthenticated`. Session identities now carry `authenticatedAt`. `@codelitdev/oauth-server-kit/express` exports `parseTrustProxy`, `DEFAULT_TRUST_PROXY` and `createClientIpMiddleware`.
  
  Requires Better Auth 1.7.16 or later (`better-auth` and `@better-auth/oauth-provider` peer floor `^1.7.16`; tested on 1.7.22), which carries fixes for GHSA-fvxx-76fc-893x, GHSA-2f9c-7xj7-gh55 and GHSA-9hm7-xhfp-cx58. A product's resource client must be bound to its real Better Auth instance (`options` and a `$context` resolving `baseURL`), as newer `@better-auth/oauth-provider` requires.
  
  **Product changes for this release**
  
  - Upgrade `better-auth` and every `@better-auth/*` package together (1.7.22 needs `@better-auth/utils` 0.5.1, `better-call` 1.4.5 and `@better-fetch/fetch` 1.3.3; mismatched copies break plugin types). If your database ran Better Auth 1.7.0–1.7.2, make `account.issuer` nullable and drop `account_issuer_accountId_uidx` (see Better Auth's 1.7 upgrade guide).
  
  - Spread `secureCookieOptions({ baseURL, cookiePrefix, clientIpHeader })` into `advanced`, `secureSessionOptions()` into `session`, and set `emailAndPassword: secureEmailAndPasswordOptions()`. Switching to `__Host-` renames the session cookie, so users sign in once more; select credentials with `sessionCookieName(advanced)`.
  - Set `app.set("trust proxy", parseTrustProxy(process.env.TRUST_PROXY))` and mount `createClientIpMiddleware` before Better Auth's handler.
  - Under `__Host-` the OAuth provider's RP-initiated logout confirmation cookie is rejected by browsers; use cross-subdomain mode if you need that step.

## 0.9.0

No changes in this release.

## 0.8.2

No changes in this release.

## 0.8.1

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

### Minor Changes

- 02277cf: `createOAuthPagesRouter` takes an optional `captcha: { provider: "cloudflare-turnstile", siteKey }`. The hosted email sign-in form then renders a Cloudflare Turnstile widget and sends its token in the `x-captcha-response` header when it asks for a code. Without `captcha` the pages are unchanged.
  
  ### Product changes
  
  To turn it on, pass `captcha` to `createOAuthPagesRouter` and add Better Auth's `captcha` plugin with `provider: "cloudflare-turnstile"`, the secret key and `endpoints: ["/email-otp/send-verification-otp"]`. Configure both or neither.

## 0.5.0

No changes in this release.

## 0.4.2

### Patch Changes

- 7e59ce1: The hosted sign-in page now shows the auth API's error `message` (for example a product's signup refusal or an expired code) instead of always "Sign-in failed. Please try again.", which stays the fallback when the response has no message.

## 0.4.1

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.0

### Patch Changes

- 047058c: Accept Better Auth 1.7 instances in `createMcpOAuthDiscoveryRoutes` without a cast: `auth.options.baseURL` is typed as `unknown` and rejected at runtime unless it is a static URL string.

## 0.1.1

### Patch Changes

- Publish OAuth Server Kit as a stable release at `0.1.1`; npm permanently
  reserves its deleted `0.1.0` version.
