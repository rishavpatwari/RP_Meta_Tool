CREATE TABLE "meta_reads" (
	"key" text PRIMARY KEY NOT NULL,
	"account_key" text NOT NULL,
	"value" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "meta_reads_account_idx" ON "meta_reads" USING btree ("account_key");--> statement-breakpoint
CREATE INDEX "meta_reads_used_idx" ON "meta_reads" USING btree ("used_at");