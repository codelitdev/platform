# @codelitdev/platform-conformance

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

### Patch Changes

- @codelitdev/platform@0.8.0

## 0.7.0

### Patch Changes

- @codelitdev/platform@0.7.0

## 0.6.0

### Patch Changes

- @codelitdev/platform@0.6.0

## 0.5.0

### Patch Changes

- ffcabaa: Serve MCP 2026-07-28. The kit now runs on the official MCP TypeScript SDK 2 (`@modelcontextprotocol/server`) and is stateless: every request is authenticated, resolved to the product context, and handled by a fresh request-local server.
  
  - Modern clients get the 2026-07-28 protocol: `server/discover`, per-request protocol envelopes, `Mcp-Method`/`Mcp-Name` header validation, `resultType`, and cache hints on `tools/list` and `server/discover` (five minutes, private by default; set `catalogCacheHint` to change it).
  - 2025-era Streamable HTTP clients keep working through the SDK's stateless legacy mode. `initialize` no longer mints an `Mcp-Session-Id`; `GET` and `DELETE` answer `405`.
  - Tool results carry `structuredContent` plus one `text` copy. The invalid `{ type: "json" }` content item is gone; strict clients such as ChatGPT rejected every result carrying it and retried, duplicating writes.
  - Tool failures, including a destructive call without `confirm: true`, are tool results with `isError: true` and `structuredContent: { code, message, details }`, returned with HTTP 200. They were JSON-RPC errors with string codes, which JSON-RPC does not allow. Authentication and context failures before dispatch return the platform error body (`{ code, message }`) with its HTTP status.
  - Tool input schemas are advertised as JSON Schema without `$schema`, so clients read them under MCP's default dialect. Annotations follow the spec (`readOnlyHint`, `destructiveHint`); the risk stays in the tool's `_meta.risk`.
  - New options: `description`, `instructions`, `catalogCacheHint`.
  - Removed exports: `createMcpSessionStore`, `McpSession`, `McpSessionStore`, `StreamableHTTPServerTransport`, `WebStandardStreamableHTTPServerTransport`, and the kit's `sessions` property.
  
  `platform-conformance` reads MCP tool failures from `isError` tool results.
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

- 047058c: Require MCP conformance adapters to expose the unauthenticated HTTP response headers and fail when the 401 response lacks a canonical protected-resource bearer challenge.
- 047058c: Document product adoption and add a standalone HTTP MCP OAuth discovery suite that does not require reference-product routes or fixtures.
- Updated dependencies [047058c]
  - @codelitdev/platform@0.2.0

## 0.1.0

### Patch Changes

- 894896a: Add the generic Platform conformance adapter and shared suites.
- Updated dependencies [894896a]
  - @codelitdev/platform@0.1.0
