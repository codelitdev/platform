---
"@codelitdev/observability": minor
"@codelitdev/mcp-server-kit": minor
---

Errors and events can carry the user and account they belong to, and the package keeps volume within PostHog's free tier.

- `runWithContext` attaches a user, groups and properties to everything captured inside it, including `expressErrorHandler`.
- Exceptions include their causes and `error_code`. A failed query's bound values are no longer sent, and long file and function names are no longer masked.
- The same error is sent at most 50 times a day per process (`errorsPerDay`). Its once-a-minute limit now applies per account.
- `capture` limits an environment to `errors` or `none`; `captureLevelFor(environment)` applies the CodeLit rule.
- `captureToolCall`, with the MCP kit's new `onToolCall`, records MCP tool usage without arguments or results. The kit's `onError` also gets the tool's `context`.
- Logs sent over OTLP have emails and secrets masked and `subject` dropped.

**Product changes for this release**

- None required. PostHog may open new issues for known errors once, because their file names changed.
- To adopt it, call `runWithContext` after authentication, pass `capture: captureLevelFor(environment)` to the server and browser factories, and connect `onToolCall` to `captureToolCall`.
