# @codelitdev/mcp-server-kit

## 0.25.0

### Patch Changes

- @codelitdev/platform@0.25.0

## 0.24.0

### Patch Changes

- Updated dependencies [48e9adc]
  - @codelitdev/platform@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [808f0ca]
  - @codelitdev/platform@0.23.0

## 0.22.0

### Patch Changes

- @codelitdev/platform@0.22.0

## 0.21.0

### Patch Changes

- @codelitdev/platform@0.21.0

## 0.20.0

### Patch Changes

- @codelitdev/platform@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [03c8d0d]
  - @codelitdev/platform@0.19.0

## 0.18.0

### Patch Changes

- @codelitdev/platform@0.18.0

## 0.17.0

### Minor Changes

- fee940a: MCP Server Card and AI Catalog discovery. `createMcpServerKit` takes an optional `serverCard` config and exposes `serverCard` and `handleServerCard()` for `GET <endpoint>/server-card`. `createAiCatalogHandler()` serves `/.well-known/ai-catalog.json`. Both are public and cacheable. `platform-conformance` adds `runMcpServerCardConformance` to check the card and catalog over a product's real HTTP stack.

### Patch Changes

- @codelitdev/platform@0.17.0

## 0.16.0

### Patch Changes

- @codelitdev/platform@0.16.0

## 0.15.0

### Patch Changes

- @codelitdev/platform@0.15.0

## 0.14.1

### Patch Changes

- @codelitdev/platform@0.14.1

## 0.14.0

### Patch Changes

- @codelitdev/platform@0.14.0

## 0.13.0

### Patch Changes

- @codelitdev/platform@0.13.0

## 0.12.0

### Patch Changes

- @codelitdev/platform@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [b20ef9f]
  - @codelitdev/platform@0.11.0

## 0.10.0

### Patch Changes

- @codelitdev/platform@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [52a5744]
  - @codelitdev/platform@0.9.0

## 0.8.2

### Patch Changes

- @codelitdev/platform@0.8.2

## 0.8.1

### Patch Changes

- @codelitdev/platform@0.8.1

## 0.8.0

### Minor Changes

- ac3b371: Every tool now advertises all four annotation hints as explicit booleans: `readOnlyHint` and `destructiveHint` from its `risk`, and `idempotentHint` and `openWorldHint` from `annotations`, defaulting to `false`. The ChatGPT Plugins Directory requires `readOnlyHint`, `destructiveHint` and `openWorldHint` to be set explicitly on every tool. Read tools used to leave `destructiveHint` out, and tools without `annotations` left out the other two.
  
  ### Product changes
  
  A tool that reaches outside the tenant's own workspace (sends email, posts to arbitrary destinations, searches the public web) should now pass `annotations: { openWorldHint: true }`; without it the kit advertises `false`.

### Patch Changes

- @codelitdev/platform@0.8.0

## 0.7.0

### Minor Changes

- 9f7ad30: MCP tool definitions take an optional `title`, `outputSchema` (a Zod object schema) and `annotations` with `idempotentHint` and `openWorldHint`. `tools/list` advertises them, and the SDK checks a successful result's `structuredContent` against `outputSchema`. `risk` still sets `readOnlyHint` and `destructiveHint`. Tools without the new fields are unchanged.

### Patch Changes

- @codelitdev/platform@0.7.0

## 0.6.0

### Patch Changes

- @codelitdev/platform@0.6.0

## 0.5.0

### Minor Changes

- ffcabaa: Serve MCP 2026-07-28. The kit now runs on the official MCP TypeScript SDK 2 (`@modelcontextprotocol/server`) and is stateless: every request is authenticated, resolved to the product context, and handled by a fresh request-local server.
  
  - Modern clients get the 2026-07-28 protocol: `server/discover`, per-request protocol envelopes, `Mcp-Method`/`Mcp-Name` header validation, `resultType`, and cache hints on `tools/list` and `server/discover` (five minutes, private by default; set `catalogCacheHint` to change it).
  - 2025-era Streamable HTTP clients keep working through the SDK's stateless legacy mode. `initialize` no longer mints an `Mcp-Session-Id`; `GET` and `DELETE` answer `405`.
  - Tool results carry `structuredContent` plus one `text` copy. The invalid `{ type: "json" }` content item is gone; strict clients such as ChatGPT rejected every result carrying it and retried, duplicating writes.
  - Tool failures, including a destructive call without `confirm: true`, are tool results with `isError: true` and `structuredContent: { code, message, details }`, returned with HTTP 200. They were JSON-RPC errors with string codes, which JSON-RPC does not allow. Authentication and context failures before dispatch return the platform error body (`{ code, message }`) with its HTTP status.
  - Tool input schemas are advertised as JSON Schema without `$schema`, so clients read them under MCP's default dialect. Annotations follow the spec (`readOnlyHint`, `destructiveHint`); the risk stays in the tool's `_meta.risk`.
  - New options: `description`, `instructions`, `catalogCacheHint`.
  - Removed exports: `createMcpSessionStore`, `McpSession`, `McpSessionStore`, `StreamableHTTPServerTransport`, `WebStandardStreamableHTTPServerTransport`, and the kit's `sessions` property.
  
  `platform-conformance` reads MCP tool failures from `isError` tool results.

### Patch Changes

- @codelitdev/platform@0.5.0

## 0.4.2

### Patch Changes

- @codelitdev/platform@0.4.2

## 0.4.1

### Patch Changes

- Updated dependencies [b04e522]
  - @codelitdev/platform@0.4.1

## 0.4.0

### Patch Changes

- Updated dependencies [7b4a9ad]
  - @codelitdev/platform@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [8cbb124]
  - @codelitdev/platform@0.3.0

## 0.2.0

### Patch Changes

- 047058c: `selectHttpCredential` and `selectMcpCredential` now reject an `Authorization` header that is present but is not `Bearer <token>` with a new `{ kind: "malformed" }` selection (error code `unauthenticated`). Previously such a header was ignored, so a request could fall back to a session cookie or API key, contrary to ADR 0001. `Bearer <token> <extra>` is also malformed now. `mcp-server-kit` rejects malformed headers before calling `authenticate`.
  
  **Product changes**
  
  - Code that branches on the selection result must handle `"malformed"` like `"ambiguous"` (return a rejected result with `selected.error`). TypeScript reports the unhandled case where the code reads `selected.credential`.
- Updated dependencies [047058c]
  - @codelitdev/platform@0.2.0

## 0.1.0

### Patch Changes

- 894896a: Add MCP transport kit: sessions, CORS, OAuth/API-key hooks, tool risk, error mapping, and parity validation.
- Updated dependencies [894896a]
  - @codelitdev/platform@0.1.0
