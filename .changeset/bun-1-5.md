---
"@codelitdev/platform-cli": minor
---

The preset and product template now use Bun 1.5.0 and type-check with
`bun check` instead of `tsc --noEmit`. Products need Bun 1.5.0 or later.
They also pin `next` 16.4.5, which fixes seven moderate security advisories
affecting 16.4.3.
