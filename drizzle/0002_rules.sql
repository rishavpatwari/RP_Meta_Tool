ALTER TABLE "ad_accounts" ADD COLUMN "purchase_action" text;--> statement-breakpoint
ALTER TABLE "brands" ADD COLUMN "ad_rules" jsonb DEFAULT '{}'::jsonb NOT NULL;