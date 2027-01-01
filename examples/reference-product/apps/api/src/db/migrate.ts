import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const migrationDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "migrations",
);

export const MIGRATION_FILES = [
  "0000_auth.sql",
  "0000_application.sql",
  "0001_billing.sql",
  "0002_billing_checkout_trial_days.sql",
  "0003_billing_plan_change_discount_codes.sql",
  "0004_billing_subscription_recurring_amount.sql",
] as const;

export async function applyMigrations(
  exec: (sql: string) => Promise<unknown>,
): Promise<void> {
  for (const file of MIGRATION_FILES) {
    const sql = readFileSync(path.join(migrationDir, file), "utf8");
    for (const statement of sql.split("--> statement-breakpoint")) {
      const trimmed = statement.trim();
      if (trimmed) await exec(trimmed);
    }
  }
}
