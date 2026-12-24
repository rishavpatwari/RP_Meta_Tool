CREATE TABLE "meta_breakdowns" (
	"account_key" text NOT NULL,
	"kind" text NOT NULL,
	"campaign_id" text NOT NULL,
	"day" date NOT NULL,
	"slice" text NOT NULL,
	"reach" bigint DEFAULT 0 NOT NULL,
	"spend" double precision DEFAULT 0 NOT NULL,
	"impressions" bigint DEFAULT 0 NOT NULL,
	"clicks" bigint DEFAULT 0 NOT NULL,
	"purchases" double precision DEFAULT 0 NOT NULL,
	"meta_purchases" double precision DEFAULT 0 NOT NULL,
	"purchase_value" double precision DEFAULT 0 NOT NULL,
	"landing_page_views" bigint DEFAULT 0 NOT NULL,
	"add_to_cart" bigint DEFAULT 0 NOT NULL,
	"initiate_checkout" bigint DEFAULT 0 NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meta_breakdowns_account_key_kind_campaign_id_day_slice_pk" PRIMARY KEY("account_key","kind","campaign_id","day","slice")
);
--> statement-breakpoint
CREATE TABLE "meta_daily" (
	"account_key" text NOT NULL,
	"level" text NOT NULL,
	"object_id" text NOT NULL,
	"day" date NOT NULL,
	"reach" bigint DEFAULT 0 NOT NULL,
	"frequency" double precision,
	"spend" double precision DEFAULT 0 NOT NULL,
	"impressions" bigint DEFAULT 0 NOT NULL,
	"clicks" bigint DEFAULT 0 NOT NULL,
	"purchases" double precision DEFAULT 0 NOT NULL,
	"meta_purchases" double precision DEFAULT 0 NOT NULL,
	"purchase_value" double precision DEFAULT 0 NOT NULL,
	"landing_page_views" bigint DEFAULT 0 NOT NULL,
	"add_to_cart" bigint DEFAULT 0 NOT NULL,
	"initiate_checkout" bigint DEFAULT 0 NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meta_daily_account_key_level_object_id_day_pk" PRIMARY KEY("account_key","level","object_id","day")
);
--> statement-breakpoint
CREATE TABLE "meta_hourly" (
	"account_key" text NOT NULL,
	"level" text NOT NULL,
	"object_id" text NOT NULL,
	"day" date NOT NULL,
	"hour" smallint NOT NULL,
	"spend" double precision DEFAULT 0 NOT NULL,
	"impressions" bigint DEFAULT 0 NOT NULL,
	"clicks" bigint DEFAULT 0 NOT NULL,
	"purchases" double precision DEFAULT 0 NOT NULL,
	"meta_purchases" double precision DEFAULT 0 NOT NULL,
	"purchase_value" double precision DEFAULT 0 NOT NULL,
	"landing_page_views" bigint DEFAULT 0 NOT NULL,
	"add_to_cart" bigint DEFAULT 0 NOT NULL,
	"initiate_checkout" bigint DEFAULT 0 NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meta_hourly_account_key_level_object_id_day_hour_pk" PRIMARY KEY("account_key","level","object_id","day","hour")
);
--> statement-breakpoint
CREATE TABLE "meta_objects" (
	"account_key" text NOT NULL,
	"id" text NOT NULL,
	"level" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"status" text DEFAULT '' NOT NULL,
	"campaign_id" text DEFAULT '' NOT NULL,
	"campaign_name" text DEFAULT '' NOT NULL,
	"adset_id" text,
	"adset_name" text,
	"brand_id" uuid,
	"daily_budget" double precision,
	"created_time" timestamp with time zone,
	"learning" text,
	"bid" jsonb,
	"thumbnail" text,
	"page_id" text,
	"instagram_id" text,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meta_objects_account_key_id_pk" PRIMARY KEY("account_key","id")
);
--> statement-breakpoint
CREATE TABLE "meta_sync_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"account_key" text NOT NULL,
	"mode" text NOT NULL,
	"trigger" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"step" text DEFAULT '' NOT NULL,
	"steps_done" integer DEFAULT 0 NOT NULL,
	"steps_total" integer DEFAULT 0 NOT NULL,
	"rows" integer DEFAULT 0 NOT NULL,
	"since" date,
	"until" date,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "meta_breakdowns_day_idx" ON "meta_breakdowns" USING btree ("account_key","kind","day");--> statement-breakpoint
CREATE INDEX "meta_daily_day_idx" ON "meta_daily" USING btree ("account_key","level","day");--> statement-breakpoint
CREATE INDEX "meta_hourly_day_idx" ON "meta_hourly" USING btree ("account_key","level","day");--> statement-breakpoint
CREATE INDEX "meta_objects_level_idx" ON "meta_objects" USING btree ("account_key","level");--> statement-breakpoint
CREATE INDEX "meta_sync_runs_acct_idx" ON "meta_sync_runs" USING btree ("account_key","started_at");