ALTER TABLE billing_checkout_attempts ADD COLUMN IF NOT EXISTS trial_days integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE billing_checkout_attempts DROP CONSTRAINT IF EXISTS billing_checkout_attempts_trial_days_check;
--> statement-breakpoint
ALTER TABLE billing_checkout_attempts ADD CONSTRAINT billing_checkout_attempts_trial_days_check CHECK (trial_days >= 0);
