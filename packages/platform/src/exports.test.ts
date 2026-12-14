import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";

describe("public exports", () => {
  it("exposes dist-only root, billing and email-domains exports and no src/", async () => {
    const pkg = JSON.parse(
      await readFile(path.join(process.cwd(), "package.json"), "utf8"),
    ) as {
      exports: Record<string, { import: string; types: string }>;
    };
    expect(Object.keys(pkg.exports)).toEqual([
      ".",
      "./billing",
      "./billing/drizzle",
      "./email-domains",
    ]);
    expect(pkg.exports["."].import).toBe("./dist/index.js");
    expect(pkg.exports["."].types).toBe("./dist/index.d.ts");
    expect(pkg.exports["./billing"].import).toBe("./dist/billing/index.js");
    expect(pkg.exports["./billing/drizzle"].import).toBe("./dist/billing/drizzle.js");
    expect(pkg.exports["./email-domains"].import).toBe("./dist/email-domains/index.js");
    expect(JSON.stringify(pkg.exports)).not.toContain("src/");
  });
});
