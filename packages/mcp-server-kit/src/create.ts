import {
  type AuthenticationResult,
  captureAndMapException,
  createPlatformError,
  type HeaderMap,
  mapTransportAuthentication,
  type PlatformError,
  selectMcpCredential,
  toPublicHttpError,
} from "@codelitdev/platform";
import {
  type CacheHint,
  type CallToolResult,
  createMcpHandler,
  McpServer,
  type ServerContext,
  type ToolAnnotations,
} from "@modelcontextprotocol/server";
import type { z } from "zod";
import { mcpCorsHeaders } from "./cors.js";
import { toMcpInputSchema, toMcpObjectSchema } from "./schema.js";
import {
  buildMcpServerCard,
  createDiscoveryDocumentHandler,
  MCP_SERVER_CARD_MEDIA_TYPE,
  type McpDiscoveryDocumentRequest,
  type McpServerCardOptions,
} from "./server-card.js";
import { patchMcpAccept, readMcpResponse, toWebRequest } from "./streamable-http.js";

export type McpToolRisk = "read" | "write" | "destructive";

export type McpToolDefinition<Context> = {
  name: string;
  /** A human-readable name clients may show instead of `name`. */
  title?: string;
  description: string;
  risk: McpToolRisk;
  inputSchema: z.ZodType;
  /**
   * The shape of a successful result. Advertised in `tools/list`, and the
   * handler's result must match it: the SDK checks `structuredContent`
   * against it.
   */
  outputSchema?: z.ZodType;
  /**
   * Hints beside the ones `risk` sets (`readOnlyHint`, `destructiveHint`).
   * Every hint is advertised as an explicit boolean; these default to false.
   */
  annotations?: Pick<ToolAnnotations, "idempotentHint" | "openWorldHint">;
  handler: (input: {
    context: Context;
    args: unknown;
    signal: AbortSignal;
  }) => Promise<unknown>;
};

export type McpToolCall<Context> = {
  server: string;
  tool: string;
  risk: McpToolRisk;
  context: Context;
  ok: boolean;
  /** The platform error code when `ok` is false. */
  errorCode?: string;
  durationMs: number;
};

export type CreateMcpServerKitOptions<Context> = {
  name: string;
  version: string;
  /** Shown to clients in `server/discover` and `initialize`. */
  description?: string;
  instructions?: string;
  authenticate: (headers: HeaderMap) => Promise<AuthenticationResult<string>>;
  resolveContext: (input: {
    principalId: string;
    credential: AuthenticationResult<string> & { kind: "authenticated" };
    headers: HeaderMap;
  }) => Promise<{ ok: true; context: Context } | { ok: false; error: PlatformError }>;
  /** Registered, and listed by `tools/list`, in this order. */
  tools: readonly McpToolDefinition<Context>[];
  /**
   * Cache hint for `tools/list` and `server/discover` results (MCP
   * 2026-07-28). The catalog is static per deployment but only served to
   * authenticated callers, so the default is five minutes, private.
   */
  catalogCacheHint?: CacheHint;
  /**
   * A public MCP Server Card (SEP-2127) for discovery. Serve it with
   * `handleServerCard()` at `<endpoint>/server-card`, outside authentication.
   */
  serverCard?: McpServerCardOptions;
  /** `context` is set when a tool threw, so the error can name its account. */
  onError?: (input: { error: unknown; source: string; context?: Context }) => void;
  /**
   * Called after each authenticated call to a registered tool, for usage
   * analytics. It gets no arguments or results. Calls the SDK rejects before
   * the tool runs, such as arguments that don't match the schema, are absent.
   */
  onToolCall?: (call: McpToolCall<Context>) => void;
};

export type McpKitRequest = {
  method: string;
  headers: HeaderMap;
  /** The parsed JSON-RPC body. */
  body?: unknown;
  signal?: AbortSignal;
};

export type McpKitResponse = {
  status: number;
  headers: Record<string, string>;
  /** A JSON-RPC message, a platform error body, or null for an empty response. */
  body: unknown;
};

const DEFAULT_CATALOG_CACHE_HINT: CacheHint = {
  ttlMs: 5 * 60 * 1000,
  cacheScope: "private",
};

function toolAnnotations(
  risk: McpToolRisk,
  hints: McpToolDefinition<unknown>["annotations"],
): ToolAnnotations {
  // Directories (ChatGPT) want every hint as an explicit boolean. Product
  // tools act on the tenant's own workspace unless they say otherwise.
  return {
    idempotentHint: hints?.idempotentHint ?? false,
    openWorldHint: hints?.openWorldHint ?? false,
    readOnlyHint: risk === "read",
    destructiveHint: risk === "destructive",
  };
}

/**
 * A tool failure is a tool result, not a JSON-RPC error, so the model sees the
 * stable platform code and can correct its call (MCP "tool execution errors").
 */
function platformToolError(error: PlatformError): CallToolResult {
  const mapped = toPublicHttpError(error);
  const structured = {
    code: mapped.body.code,
    message: mapped.body.message,
    details: mapped.body.details ?? null,
  };
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(structured) }],
    structuredContent: structured,
  };
}

function isPlatformErrorResult(value: unknown): value is { error: PlatformError } {
  if (!value || typeof value !== "object" || !("error" in value)) return false;
  const error = (value as { error: unknown }).error;
  return Boolean(error && typeof error === "object" && "code" in error);
}

function toolResult(result: unknown): CallToolResult {
  const structured =
    result && typeof result === "object" && !Array.isArray(result)
      ? (result as Record<string, unknown>)
      : { value: result ?? null };
  return {
    content: [{ type: "text", text: JSON.stringify(structured) }],
    structuredContent: structured,
  };
}

function platformErrorResponse(
  error: PlatformError,
  cors: Record<string, string>,
): McpKitResponse {
  const mapped = toPublicHttpError(error);
  return { status: mapped.status, headers: { ...cors }, body: mapped.body };
}

/**
 * A stateless MCP endpoint serving protocol 2026-07-28 and, through the SDK's
 * stateless legacy mode, 2025-era Streamable HTTP clients. Every request is
 * authenticated and resolved to a product context before a fresh, request-local
 * server handles it; nothing is kept between requests.
 */
export function createMcpServerKit<Context>(
  options: CreateMcpServerKitOptions<Context>,
) {
  // Zod-to-JSON-Schema conversion happens once per process, not per request.
  const tools = options.tools.map((tool) => ({
    tool,
    inputSchema: toMcpInputSchema(tool.inputSchema),
    outputSchema: tool.outputSchema
      ? toMcpObjectSchema(tool.outputSchema, "output")
      : undefined,
  }));
  const catalogCacheHint = options.catalogCacheHint ?? DEFAULT_CATALOG_CACHE_HINT;
  const serverCard = options.serverCard
    ? buildMcpServerCard({
        ...options.serverCard,
        version: options.serverCard.version ?? options.version,
        description: options.serverCard.description ?? options.description ?? "",
      })
    : undefined;
  const serveServerCard = serverCard
    ? createDiscoveryDocumentHandler(serverCard, MCP_SERVER_CARD_MEDIA_TYPE)
    : undefined;

  function reportError(error: unknown, source: string, context?: Context) {
    try {
      options.onError?.({ error, source, context });
    } catch {
      // Error reporting must not alter the MCP response.
    }
  }

  function reportToolCall(call: McpToolCall<Context>) {
    try {
      options.onToolCall?.(call);
    } catch {
      // Analytics must not alter the MCP response.
    }
  }

  function contextFrom(ctx: ServerContext): Context | undefined {
    return ctx.http?.authInfo?.extra?.context as Context | undefined;
  }

  function buildServer(): McpServer {
    const server = new McpServer(
      {
        name: options.name,
        version: options.version,
        ...(options.description ? { description: options.description } : {}),
      },
      {
        ...(options.instructions ? { instructions: options.instructions } : {}),
        cacheHints: {
          "tools/list": catalogCacheHint,
          "server/discover": catalogCacheHint,
        },
      },
    );
    for (const { tool, inputSchema, outputSchema } of tools) {
      server.registerTool(
        tool.name,
        {
          ...(tool.title ? { title: tool.title } : {}),
          description: tool.description,
          inputSchema,
          ...(outputSchema ? { outputSchema } : {}),
          annotations: toolAnnotations(tool.risk, tool.annotations),
          _meta: { risk: tool.risk },
        },
        async (args, ctx) => {
          const context = contextFrom(ctx);
          if (!context) {
            return platformToolError(createPlatformError("unauthenticated"));
          }
          const startedAt = performance.now();
          const finish = (result: CallToolResult, errorCode?: string) => {
            reportToolCall({
              server: options.name,
              tool: tool.name,
              risk: tool.risk,
              context,
              ok: !errorCode,
              ...(errorCode ? { errorCode } : {}),
              durationMs: performance.now() - startedAt,
            });
            return result;
          };
          const fail = (error: PlatformError) =>
            finish(platformToolError(error), toPublicHttpError(error).body.code);
          const signal = ctx.mcpReq.signal;
          if (signal.aborted) {
            return fail(createPlatformError("internal_error"));
          }
          const rawArgs = (args ?? {}) as Record<string, unknown>;
          if (tool.risk === "destructive" && rawArgs.confirm !== true) {
            return fail(
              createPlatformError("forbidden", {
                safeDetails: { confirmation: "required" },
              }),
            );
          }
          const parsed = tool.inputSchema.safeParse(rawArgs);
          if (!parsed.success) {
            return fail(createPlatformError("validation_failed"));
          }
          try {
            const result = await tool.handler({ context, args: parsed.data, signal });
            return isPlatformErrorResult(result)
              ? fail(result.error)
              : finish(toolResult(result));
          } catch (thrown) {
            reportError(thrown, "mcp.tool", context);
            return fail(captureAndMapException(thrown));
          }
        },
      );
    }
    return server;
  }

  const handler = createMcpHandler(() => buildServer(), {
    legacy: "stateless",
    onerror: (error) => reportError(error, "mcp.protocol"),
  });
  let closed = false;

  async function authenticateHeaders(headers: HeaderMap) {
    const selected = selectMcpCredential(headers);
    let auth: AuthenticationResult<string>;
    if (selected.kind === "absent") {
      auth = { kind: "absent" };
    } else if (selected.kind === "ambiguous" || selected.kind === "malformed") {
      auth = { kind: "rejected", error: selected.error };
    } else {
      auth = await options.authenticate(headers);
    }
    return mapTransportAuthentication(auth, { transport: "mcp" });
  }

  async function handle(request: McpKitRequest): Promise<McpKitResponse> {
    const headers = patchMcpAccept(request.headers);
    const cors = mcpCorsHeaders(headers);
    const method = request.method.toUpperCase();
    if (method === "OPTIONS") {
      return { status: 204, headers: cors, body: null };
    }
    if (closed) {
      return {
        ...platformErrorResponse(createPlatformError("internal_error"), cors),
        status: 503,
      };
    }
    // Streamable HTTP without sessions is POST-only: there is no standalone
    // GET stream and no session to DELETE.
    if (method !== "POST") {
      return {
        status: 405,
        headers: { ...cors, Allow: "POST, OPTIONS" },
        body: toPublicHttpError(createPlatformError("validation_failed")).body,
      };
    }

    // Every MCP request is protected, `server/discover` and legacy
    // `initialize` included.
    const auth = await authenticateHeaders(headers);
    if (auth.kind !== "authenticated") {
      return platformErrorResponse(
        auth.kind === "rejected" ? auth.error : createPlatformError("unauthenticated"),
        cors,
      );
    }
    const resolved = await options.resolveContext({
      principalId: auth.principalId,
      credential: auth,
      headers,
    });
    if (!resolved.ok) return platformErrorResponse(resolved.error, cors);
    if (request.signal?.aborted) {
      return platformErrorResponse(createPlatformError("internal_error"), cors);
    }

    const response = await handler.fetch(
      toWebRequest({ headers, body: request.body, signal: request.signal }),
      {
        parsedBody: request.body,
        authInfo: {
          // The credential never enters the MCP layer; tools read the
          // resolved product context instead.
          token: "kit",
          clientId: auth.principalId,
          scopes: [],
          extra: { context: resolved.context },
        },
      },
    );
    const result = await readMcpResponse(response);
    return {
      status: result.status,
      headers: { ...cors, ...result.headers },
      body: result.body,
    };
  }

  /**
   * Answer `GET <endpoint>/server-card`. Public by design: call it before any
   * authentication. Returns 404 when the kit has no `serverCard` config.
   */
  function handleServerCard(request: McpDiscoveryDocumentRequest): McpKitResponse {
    if (!serveServerCard) {
      return {
        status: 404,
        headers: {},
        body: toPublicHttpError(createPlatformError("not_found")).body,
      };
    }
    return serveServerCard(request);
  }

  return {
    handle,
    handleServerCard,
    /** The Server Card, for building the domain's AI Catalog. */
    serverCard,
    listTools: () => [...options.tools],
    shutdown: async () => {
      closed = true;
      await handler.close();
    },
  };
}

export type McpServerKit<Context> = ReturnType<typeof createMcpServerKit<Context>>;
