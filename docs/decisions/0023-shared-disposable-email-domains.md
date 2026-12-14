# ADR 0023: Shared disposable email domain list

Status: accepted  
Date: 2026-12-14

## Context

SendLit refuses sign-ups from disposable (throwaway) email addresses and drops
signup-form submissions from them. It vendors the
[disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains)
blocklist (CC0) and refreshes it with a weekly workflow. CourseLit needs the
same check for sign-ups, and other products will too. Copying the list and the
workflow into each product means several lists drifting apart.

Paid validation APIs catch newer domains but cost per check, add a network call
to sign-up, and send people's addresses to a third party. The npm packages that
republish the list update only as often as someone publishes them.

## Decision

- `@codelitdev/platform/email-domains` holds the list and the helpers
  (`isDisposableEmail`, `isDisposableDomain`, `isFreeEmailDomain`,
  `isRoleAddress`, `emailDomain`). It is a subpath so importing the root
  export does not load about 12k domains.
- The list is a generated TypeScript module, one domain per line, so `tsc`
  ships it in `dist` with no file reads at runtime, and refresh diffs stay
  reviewable. Matching covers subdomains of a listed domain.
- A weekly workflow refreshes it from upstream, refusing a list that is small,
  shrank by more than 20%, has invalid entries or lists a known free provider,
  and opens a PR with a patch Changeset so the next release ships it.
- The package only classifies. Products decide what to do: block, flag or
  drop quietly, and whether a tenant can turn it off.

## Consequences

- Products pick up list changes by updating `@codelitdev/platform`.
- New throwaway domains still get through until upstream lists them; products
  keep captcha and rate limits alongside this check.
