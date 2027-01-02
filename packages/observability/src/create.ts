import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import pino, { type Logger } from "pino";
import type { CaptureLevel } from "./capture-level.js";
import { type Clock, createDailyCap, createDedupe, createSourceCap } from "./limits.js";
import {
  opaqueSubjectId,
  pickAllowlisted,
  redactErrorMessage,
  redactStack,
  redactText,
} from "./redaction.js";
import { createBatchSender } from "./transport.js";

export type ObservabilityClock = Clock;

export type CaptureClient = {
  captureException(
    error: Error,
    distinctId: string,
    properties: Record<string, unknown>,
  ): void;
  capture(input: {
    event: string;
    distinctId: string;
    properties: Record<string, unknown>;
  }): void;
  shutdown(): Promise<void>;
};

type OtlpValue =
  | { stringValue: string }
  | { intValue: string }
  | { doubleValue: number }
  | { boolValue: boolean };

function otlpValue(value: unknown): OtlpValue | null {
  if (typeof value === "string") return { stringValue: logText(value) };
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isInteger(value)
      ? { intValue: String(value) }
      : { doubleValue: value };
  }
  if (value && typeof value === "object") {
    return { stringValue: logText(JSON.stringify(value)) };
  }
  return null;
}

/** pino levels as OTLP severities (trace 1, debug 5, info 9, warn 13, error 17, fatal 21). */
function otlpSeverity(level: unknown) {
  const n = typeof level === "number" ? level : 30;
  if (n >= 60) return { severityNumber: 21, severityText: "fatal" };
  if (n >= 50) return { severityNumber: 17, severityText: "error" };
  if (n >= 40) return { severityNumber: 13, severityText: "warn" };
  if (n >= 30) return { severityNumber: 9, severityText: "info" };
  if (n >= 20) return { severityNumber: 5, severityText: "debug" };
  return { severityNumber: 1, severityText: "trace" };
}

/** pino fields the record or its resource already carries. */
const LOG_RECORD_FIELDS = new Set([
  "level",
  "time",
  "msg",
  "service",
  "environment",
  "name",
]);

/** Longest log body or attribute sent. */
const LOG_TEXT_LIMIT = 10_000;
const logText = (text: string) =>
  redactText(text, LOG_TEXT_LIMIT, { keepLongTokens: true });

/**
 * One pino JSON line as an OTLP log record. The message is the body and the
 * other fields become attributes, so log tools can filter on them. Logs leave
 * the server here, so emails and secrets are masked and email subjects dropped.
 */
export function otlpLogRecord(line: string) {
  let entry: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(line);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      entry = parsed as Record<string, unknown>;
    }
  } catch {
    // Not JSON: send the line as it is.
  }
  if (!entry) return { ...otlpSeverity(30), body: { stringValue: logText(line) } };
  const attributes: Array<{ key: string; value: OtlpValue }> = [];
  for (const [key, value] of Object.entries(entry)) {
    if (LOG_RECORD_FIELDS.has(key) || key === "subject") continue;
    const otlp = otlpValue(value);
    if (otlp) attributes.push({ key, value: otlp });
  }
  const time = typeof entry.time === "number" ? entry.time : Date.now();
  return {
    timeUnixNano: `${Math.round(time)}000000`,
    ...otlpSeverity(entry.level),
    body: { stringValue: logText(typeof entry.msg === "string" ? entry.msg : line) },
    attributes,
  };
}

function createOtlpLogStream(input: {
  endpoint: string;
  headers?: Record<string, string>;
  serviceName: string;
  environment: string;
}) {
  const resource = {
    attributes: [
      { key: "service.name", value: { stringValue: input.serviceName } },
      {
        key: "deployment.environment",
        value: { stringValue: input.environment },
      },
    ],
  };
  const sender = createBatchSender<string>({
    send: (messages, signal) =>
      fetch(input.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", ...input.headers },
        body: JSON.stringify({
          resourceLogs: [
            {
              resource,
              scopeLogs: [
                {
                  scope: { name: input.serviceName },
                  logRecords: messages.map(otlpLogRecord),
                },
              ],
            },
          ],
        }),
        signal,
      }),
  });
  return {
    stream: {
      write(message: string) {
        sender.push(message.trim());
      },
    },
    shutdown: () => sender.shutdown(),
  };
}

const STACK_FRAME =
  /^\s*at (?:async )?(?:(.+?) \()?(?:(.+):(\d+):(\d+)|([^)]+))\)?\s*$/;
const STACK_FRAME_LIMIT = 50;

/**
 * V8 stack lines as PostHog error-tracking frames, oldest call first (the
 * order PostHog's SDKs send). Error tracking builds issues from
 * `$exception_list`; without it a server exception never becomes an issue.
 */
export function stackFrames(stack: string) {
  const frames: Array<Record<string, unknown>> = [];
  for (const line of stack.split("\n")) {
    const match = line.match(STACK_FRAME);
    if (!match) continue;
    const raw = match[2] ?? match[5] ?? "";
    const filename = raw.startsWith("file://") ? raw.slice(7) : raw;
    frames.push({
      platform: "node:javascript",
      filename,
      function: match[1] ?? "?",
      ...(match[3] ? { lineno: Number(match[3]), colno: Number(match[4]) } : {}),
      in_app:
        Boolean(filename) &&
        !filename.includes("/node_modules/") &&
        !filename.startsWith("node:") &&
        filename !== "native" &&
        filename !== "<anonymous>",
    });
  }
  return frames.reverse().slice(-STACK_FRAME_LIMIT);
}

const MAX_CAUSES = 3;

/** The error followed by what caused it, outermost first. */
function errorChain(error: Error): Error[] {
  const chain: Error[] = [];
  let current: unknown = error;
  while (current instanceof Error && chain.length <= MAX_CAUSES) {
    if (chain.includes(current)) break;
    chain.push(current);
    current = current.cause;
  }
  return chain;
}

function createHttpCaptureClient(input: {
  apiKey: string;
  host?: string;
}): CaptureClient {
  const endpoint = `${(input.host ?? "https://app.posthog.com").replace(/\/$/, "")}/batch/`;
  const sender = createBatchSender<Record<string, unknown>>({
    send: (batch, signal) =>
      fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${input.apiKey}`,
        },
        body: JSON.stringify({ api_key: input.apiKey, batch }),
        signal,
      }),
  });
  // Events wait in a batch, so each carries the time it happened.
  const send = (payload: Record<string, unknown>) =>
    sender.push({ ...payload, timestamp: new Date().toISOString() });
  return {
    captureException(error, distinctId, properties) {
      send({
        event: "$exception",
        distinct_id: distinctId,
        properties: {
          ...properties,
          $exception_message: error.message,
          $exception_type: error.name,
          $exception_list: errorChain(error).map((entry) => ({
            type: entry.name,
            value: entry.message,
            mechanism: { handled: true, synthetic: false },
            stacktrace: { type: "raw", frames: stackFrames(entry.stack ?? "") },
          })),
          $exception_stack_trace_raw: (error.stack ?? "").slice(0, 2_000),
        },
      });
    },
    capture(input) {
      send({
        event: input.event,
        distinct_id: input.distinctId,
        properties: input.properties,
      });
    },
    shutdown: () => sender.shutdown(),
  };
}

export type ContextPolicy = {
  propertyAllowlist: ReadonlySet<string>;
  /** Allowlisted keys holding opaque record ids (for example `team_id`).
   * Their values are sent as-is apart from email and secret masking. Don't
   * list keys that can hold session or access tokens. */
  identifierKeys?: ReadonlySet<string>;
};

export type CreateObservabilityOptions = {
  serviceName: string;
  environment: string;
  posthog?: {
    apiKey: string;
    host?: string;
    client?: CaptureClient;
  };
  logs?: {
    level?: string;
    otlp?: {
      endpoint: string;
      headers?: Record<string, string>;
    };
  };
  contextPolicy: ContextPolicy;
  /** How much to send. Pass `captureLevelFor(environment)` for the CodeLit
   * rule. Defaults to `all`. */
  capture?: CaptureLevel;
  /** Most times a day one error (same source, type and place) is sent, per
   * process. Later ones are counted in the next one's `skipped_count`.
   * Defaults to 50. */
  errorsPerDay?: number;
  /** Most tool calls sent a day, per process. Defaults to 2,000. */
  toolCallsPerDay?: number;
  clock?: Clock;
  perSourceCap?: number;
  dedupeTtlMs?: number;
  dedupeMaxKeys?: number;
};

/** Who a piece of work is for. Take it from the authenticated session, never
 * from request headers. */
export type TelemetryContext = {
  subjectId?: unknown;
  groups?: Record<string, unknown>;
  /** Added to every event and exception, through the allowlist. */
  properties?: Record<string, unknown>;
};

export type CaptureToolCallInput = {
  /** The MCP server's name. */
  server: string;
  tool: string;
  ok: boolean;
  /** A stable code such as `validation_failed`, never a message. */
  errorCode?: string;
  durationMs: number;
  subjectId?: unknown;
  groups?: Record<string, unknown>;
  properties?: Record<string, unknown>;
};

export type CaptureEventInput = {
  event: string;
  source: string;
  subjectId?: unknown;
  properties?: Record<string, unknown>;
  /** PostHog groups the event belongs to, as `{ groupType: groupKey }`
   * (for example `{ school: "sch_123" }`). Keys are opaque record ids. */
  groups?: Record<string, unknown>;
  /** Person properties to set (`$set`), filtered by the same allowlist. */
  personProperties?: Record<string, unknown>;
  /** Product events pass `false`: each occurrence counts, so the 60-second
   * fingerprint dedupe that protects noisy signals must not drop them. The
   * per-source cap still applies. Defaults to `true`. */
  dedupe?: boolean;
  /** `false` sends `$process_person_profile: false`: the event creates no
   * person. PostHog does not link personless events to groups, so when group
   * analytics must count an event, send it under a stable subject per group
   * instead. Defaults to `true`. */
  processPerson?: boolean;
};

export type IdentifyGroupInput = {
  groupType: string;
  groupKey: unknown;
  source: string;
  /** Group properties (`$group_set`), filtered by the allowlist. */
  properties?: Record<string, unknown>;
};

export type Observability = {
  logger: Logger;
  /** Runs `fn` so that everything captured inside it, async work included,
   * carries this context. Nested contexts merge, and values passed to a
   * capture call win. In Express: `runWithContext({ subjectId }, next)`. */
  runWithContext<T>(context: TelemetryContext, fn: () => T): T;
  /** Records one MCP tool call. Arguments and results are never sent. */
  captureToolCall(input: CaptureToolCallInput): void;
  captureEvent(input: CaptureEventInput): void;
  /** Sets properties on a PostHog group, such as a school's plan. */
  identifyGroup(input: IdentifyGroupInput): void;
  captureException(input: {
    error: unknown;
    source: string;
    subjectId?: unknown;
    groups?: Record<string, unknown>;
    context?: Record<string, unknown>;
    severity?: "error" | "warning" | "critical";
  }): void;
  expressErrorHandler(
    error: unknown,
    req: Request,
    res: Response,
    next: NextFunction,
  ): void;
  shutdown(timeoutMs?: number): Promise<void>;
  enabled: boolean;
};

/** A group key is an opaque record id: kept as-is apart from email masking. */
function groupKeyOf(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const key = redactText(String(value).trim(), 200, { keepLongTokens: true });
  return key || null;
}

function groupKeys(groups: Record<string, unknown> | undefined) {
  if (!groups) return null;
  const out: Record<string, string> = {};
  for (const [type, value] of Object.entries(groups)) {
    const key = groupKeyOf(value);
    if (type.trim() && key) out[type.trim()] = key;
  }
  return Object.keys(out).length ? out : null;
}

const systemClock: Clock = { now: () => new Date() };

/** A masked copy of an error and up to three of its causes. */
function redactError(error: Error, depth = 0): Error {
  const copy = new Error(redactErrorMessage(error.message));
  copy.name = error.name || "Error";
  copy.stack = redactStack(error.stack ?? "");
  if (error.cause instanceof Error && depth < MAX_CAUSES) {
    copy.cause = redactError(error.cause, depth + 1);
  }
  return copy;
}

/** The first short code on the error or its causes, such as Postgres `42P01`
 * or `ECONNREFUSED`. */
function errorCodeOf(error: Error): string | undefined {
  for (const entry of errorChain(error)) {
    const code = (entry as { code?: unknown }).code;
    if (typeof code === "string" && /^\w{1,64}$/.test(code)) return code;
  }
  return undefined;
}

function errorParts(error: unknown) {
  const original =
    error instanceof Error
      ? error
      : new Error(typeof error === "string" ? error : "Unknown error thrown");
  const normalized = redactError(original);
  // The message can span lines, so look for the first frame.
  const stackTop =
    error instanceof Error
      ? (normalized.stack ?? "").split("\n").find((line) => /^\s*at /.test(line))
      : undefined;
  return {
    name: normalized.name,
    message: normalized.message,
    stackTop: (stackTop ?? "").trim().slice(0, 300),
    code: errorCodeOf(original),
    normalized,
  };
}

/**
 * Explicit factory. Does not read environment variables or create SDK
 * clients at module import. Tenant identity is an opaque `subjectId`.
 */
export function createObservability(
  options: CreateObservabilityOptions,
): Observability {
  const clock = options.clock ?? systemClock;
  const level = options.capture ?? "all";
  const otlp =
    options.logs?.otlp && level !== "none"
      ? createOtlpLogStream({
          ...options.logs.otlp,
          serviceName: options.serviceName,
          environment: options.environment,
        })
      : null;
  const logger = pino(
    {
      name: options.serviceName,
      level: options.logs?.level ?? "info",
      redact: {
        paths: [
          "authorization",
          "cookie",
          "headers.authorization",
          "headers.cookie",
          'headers["x-api-key"]',
          "password",
          "secret",
          "token",
          "body",
          "email",
          "card",
        ],
        remove: true,
      },
      base: {
        service: options.serviceName,
        environment: options.environment,
      },
    },
    otlp
      ? pino.multistream([{ stream: process.stdout }, { stream: otlp.stream }])
      : undefined,
  );
  const client =
    options.posthog && level !== "none"
      ? (options.posthog.client ?? createHttpCaptureClient(options.posthog))
      : null;
  /** The client for product events, which only `all` sends. */
  const eventClient = level === "all" ? client : null;
  const enabled = Boolean(client || otlp);
  const storage = new AsyncLocalStorage<TelemetryContext>();
  const dedupe = createDedupe({
    ttlMs: options.dedupeTtlMs ?? 60_000,
    maxKeys: options.dedupeMaxKeys ?? 10_000,
    clock,
  });
  const cap = createSourceCap({
    perSource: options.perSourceCap ?? 100,
    clock,
  });
  const errorCap = createDailyCap({
    perDay: options.errorsPerDay ?? 50,
    maxKeys: options.dedupeMaxKeys ?? 10_000,
    clock,
  });
  const toolCallCap = createDailyCap({
    perDay: options.toolCallsPerDay ?? 2_000,
    maxKeys: 1,
    clock,
  });
  const seenExpress = new WeakSet<object>();
  const allowlisted = (properties: Record<string, unknown>) =>
    pickAllowlisted(
      properties,
      options.contextPolicy.propertyAllowlist,
      options.contextPolicy.identifierKeys,
    );

  /** What a capture call passed, on top of the surrounding context. */
  function withContext(
    input: TelemetryContext,
  ): Required<Pick<TelemetryContext, "properties">> & TelemetryContext {
    const context = storage.getStore();
    return {
      subjectId: input.subjectId ?? context?.subjectId,
      groups: { ...context?.groups, ...input.groups },
      properties: { ...context?.properties, ...input.properties },
    };
  }

  const captureException: Observability["captureException"] = (input) => {
    if (!client) return;
    try {
      const parts = errorParts(input.error);
      const context = withContext({
        subjectId: input.subjectId,
        groups: input.groups,
        properties: input.context,
      });
      const subject = opaqueSubjectId(context.subjectId);
      const groups = groupKeys(context.groups);
      const fingerprint = `${input.source}|${parts.name}|${parts.stackTop}`;
      // Once a minute per account, so one account's errors don't hide another's.
      const account = `${subject}|${groups ? JSON.stringify(groups) : ""}`;
      if (
        dedupe.shouldSkip(`${fingerprint}|${account}`) ||
        cap.isLimited(input.source)
      ) {
        errorCap.skip(fingerprint);
        return;
      }
      const { send, skipped } = errorCap.take(fingerprint);
      if (!send) return;
      client.captureException(parts.normalized, subject, {
        service: options.serviceName,
        environment: options.environment,
        source: input.source,
        subject_id: subject,
        severity: input.severity ?? "error",
        error_name: parts.name,
        error_message: parts.message,
        error_stack_top: parts.stackTop,
        ...(parts.code ? { error_code: parts.code } : {}),
        ...(skipped ? { skipped_count: skipped } : {}),
        ...allowlisted(context.properties),
        ...(groups ? { $groups: groups } : {}),
      });
    } catch {
      // Telemetry must never fail the caller.
    }
  };

  return {
    logger,
    enabled,
    runWithContext(context, fn) {
      return storage.run(withContext(context), fn);
    },
    captureToolCall(input) {
      if (!eventClient) return;
      try {
        if (!toolCallCap.take("tool_call").send) return;
        const context = withContext(input);
        const subject = opaqueSubjectId(context.subjectId);
        const groups = groupKeys(context.groups);
        eventClient.capture({
          event: "$mcp_tool_call",
          distinctId: subject,
          properties: {
            ...allowlisted(context.properties),
            service: options.serviceName,
            environment: options.environment,
            subject_id: subject,
            $mcp_source: "posthog_mcp_analytics",
            $mcp_server_name: input.server,
            $mcp_tool_name: input.tool,
            $mcp_is_error: !input.ok,
            $mcp_duration_ms: Math.max(0, Math.round(input.durationMs)),
            ...(input.errorCode
              ? { $mcp_error_type: redactText(input.errorCode, 100) }
              : {}),
            // Our MCP servers keep no sessions; PostHog asks for a fresh id then.
            $session_id: `ses_${randomUUID().replaceAll("-", "")}`,
            ...(groups ? { $groups: groups } : {}),
          },
        });
      } catch {
        // Telemetry must never fail the caller.
      }
    },
    captureEvent(input) {
      if (!eventClient) return;
      try {
        const context = withContext(input);
        const subject = opaqueSubjectId(context.subjectId);
        const fingerprint = `${input.source}|event|${input.event}|${subject}`;
        if (input.dedupe !== false && dedupe.shouldSkip(fingerprint)) return;
        if (cap.isLimited(input.source)) return;
        const groups = groupKeys(context.groups);
        const personProperties = input.personProperties
          ? allowlisted(input.personProperties)
          : {};
        eventClient.capture({
          event: input.event,
          distinctId: subject,
          properties: {
            service: options.serviceName,
            environment: options.environment,
            source: input.source,
            subject_id: subject,
            ...allowlisted(context.properties),
            ...(groups ? { $groups: groups } : {}),
            ...(input.processPerson === false
              ? { $process_person_profile: false }
              : Object.keys(personProperties).length
                ? { $set: personProperties }
                : {}),
          },
        });
      } catch {
        // Telemetry must never fail the caller.
      }
    },
    identifyGroup(input) {
      if (!eventClient) return;
      try {
        const groupType = input.groupType.trim();
        const groupKey = groupKeyOf(input.groupKey);
        if (!groupType || !groupKey || cap.isLimited(input.source)) return;
        eventClient.capture({
          event: "$groupidentify",
          // PostHog's SDKs use `$type_key`, which keeps it apart from real
          // distinct ids. PostHog drops a personless `$groupidentify`, so it
          // must not set `$process_person_profile: false`.
          distinctId: `$${groupType}_${groupKey}`,
          properties: {
            $group_type: groupType,
            $group_key: groupKey,
            $group_set: {
              service: options.serviceName,
              environment: options.environment,
              ...allowlisted(input.properties ?? {}),
            },
          },
        });
      } catch {
        // Telemetry must never fail the caller.
      }
    },
    captureException,
    expressErrorHandler(error, _req, _res, next) {
      if (error && typeof error === "object") {
        if (seenExpress.has(error)) {
          next(error);
          return;
        }
        seenExpress.add(error);
      }
      captureException({ error, source: "express" });
      next(error);
    },
    async shutdown(timeoutMs = 2000) {
      if (!client && !otlp) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      });
      try {
        await Promise.race([
          Promise.all([
            client?.shutdown() ?? Promise.resolve(),
            otlp?.shutdown() ?? Promise.resolve(),
          ]).then(() => undefined),
          timeout,
        ]);
      } catch {
        // best-effort
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}
