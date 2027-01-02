/**
 * How much telemetry an environment sends: `all`, `errors` (exceptions and
 * logs, no product events, tool calls or replays), or `none`.
 */
export type CaptureLevel = "all" | "errors" | "none";

/** The CodeLit rule: production sends everything, a developer's machine and
 * test runs nothing, and any other environment, such as QA, errors only. */
export function captureLevelFor(environment: string): CaptureLevel {
  switch (environment.trim().toLowerCase()) {
    case "production":
      return "all";
    case "development":
    case "local":
    case "test":
      return "none";
    default:
      return "errors";
  }
}
