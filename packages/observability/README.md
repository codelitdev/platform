# @codelitdev/observability

Explicit `createObservability` factory for structured stdout logging and
optional exception/event capture. The package does not read environment
variables or construct SDK clients at import. Products pass configuration
and own event catalogs. Tenant identity is an opaque `subjectId`.

Pass `posthog: { apiKey }` for best-effort HTTP capture or provide a typed
client in tests. `logs.otlp` adds an OTLP/HTTP log fan-out while structured
stdout remains enabled; both remote pipelines are failure-isolated and
timeout-bounded during shutdown. Log records carry `service.name` and
`deployment.environment` as resource attributes, the pino level as severity,
the message as body and the remaining fields as attributes.

Exceptions are sent with `$exception_list` (type, message and stack frames),
which PostHog error tracking needs to group them into issues.

Both pipelines queue what they send and post it in batches (PostHog
`/batch/`, one OTLP request per batch): every second or once 50 items are
waiting, with a 10-second request timeout and two retries on network errors,
429 and 5xx. The queue holds at most 1,000 items, dropping the oldest. Call
`shutdown()` before a process exits, or queued items are lost.

`contextPolicy.propertyAllowlist` decides which properties are sent. String
values are masked for emails, secrets and anything that looks like a token
(24 or more letters, digits, `-` or `_`). List keys that hold opaque record
ids, such as `team_id`, in `contextPolicy.identifierKeys` so their UUIDs are
not masked too. Never list a key that can hold a session or access token.

`captureEvent` takes optional `groups` (`{ school: id }`, sent as PostHog
`$groups` so funnels can be measured per account, not per person) and
`personProperties` (sent as `$set`, through the same allowlist). Its
60-second fingerprint dedupe suits noisy signals; product events pass
`dedupe: false` so each occurrence counts. `processPerson: false` sends an
event that creates no person; PostHog does not link such events to groups,
so when group analytics must count an event with no signed-in user behind it,
send it under one stable subject per group instead. `identifyGroup` sets
allowlisted properties on a group, such as its plan, under PostHog's
`$type_key` distinct id. The `distinct_id` is the
`subjectId` as given: pass the same user id the browser identifies with, or
server and browser events land on different people.

## Context, errors and limits

Wrap each request or job in `runWithContext`, and everything captured inside
it, `expressErrorHandler` included, names the user and account:

```ts
// After authentication. Never take the user from a request header.
app.use((req, _res, next) =>
  observability.runWithContext(
    { subjectId: req.user.id, groups: { team: req.team.id }, properties: { team_id: req.team.id } },
    next,
  ),
);
```

An exception carries up to three of its causes, and `error_code` from the
error or a cause (such as Postgres `42P01`). The bound values Drizzle adds to
a failed query's message are removed.

The same error (source, type and place) is sent at most once a minute per
account and 50 times a day per process (`errorsPerDay`). The next one sent
says how many were held back in `skipped_count`; a restart loses that count.

`capture` sets how much an environment sends: `all`, `errors` or `none`. Pass
`captureLevelFor(environment)`, here and to the browser client, to send
everything from production, errors and logs from QA, and nothing from
development and tests.

Shipped logs have emails and secrets masked and `subject` dropped. Stdout is
not changed by this, so names and other personal data still don't belong in
either.

`captureToolCall` records an MCP tool call for PostHog's MCP analytics: the
tool, outcome and duration, never its arguments or result. Call it from the
MCP kit's `onToolCall`. At most 2,000 are sent a day per process
(`toolCallsPerDay`).

## Browser

Next.js (and other browser) apps use `createBrowserObservability` from
`@codelitdev/observability/browser`. Pass `apiKey` from request-time env
(`POSTHOG_API_KEY`), not `NEXT_PUBLIC_*`, so OSS images can enable telemetry
at container start. Missing `apiKey` is a no-op and does not load
`posthog-js`. After init, call `identify({ id })` with a stable auth user id
and `reset()` on logout. Call `group("school", id)` once the
active account is known so browser events join the same group as server
events. Uncaught errors and unhandled rejections are captured as
`$exception` unless `captureExceptions: false`. Session recording uses
PostHog JS defaults; enable Session replay on the project to record.
