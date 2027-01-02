# ADR 0026: Telemetry context and limits

Status: accepted  
Date: 2026-12-31

## Context

CodeLit's products use PostHog and should stay on its free tier. Errors
arrived without the account they affected, without the database error behind a
failed query, and with long file names masked. One failing job could also use
up a month's allowance. PostHog now offers MCP analytics, but does not clearly
say how it is billed.

## Decision

- Products call a vendor-neutral API. PostHog's event and property names stay
  inside `@codelitdev/observability`.
- `runWithContext` carries the user and account through async work. They come
  from the authenticated session, not from headers a caller can set.
- Exceptions include their causes and an error code, and never a failed
  query's values.
- The package limits volume itself: a repeated error is sent 50 times a day
  and MCP tool calls 2,000 times a day, per process. This bounds the cost
  whatever a vendor charges.
- Production sends everything, QA sends errors and logs, development and tests
  send nothing. Products opt in with `captureLevelFor`.
- MCP tool calls are recorded without arguments, results or the agent's stated
  intent. We send the events ourselves instead of adding PostHog's MCP SDK.

## Consequences

- Counts of errors and tool calls above the limits are too low. Errors report
  `skipped_count`; tool calls do not.
- Limits are per process and reset when it restarts.
- PostHog may open new issues for known errors once, because their file names
  are no longer masked.
