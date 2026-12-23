CREATE TABLE "creative_inbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"product_id" uuid,
	"product_ref" text,
	"external_id" text NOT NULL,
	"source" text DEFAULT 'creative-studio' NOT NULL,
	"route" text NOT NULL,
	"language" text,
	"title" text,
	"storage_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"bytes" integer NOT NULL,
	"width" integer,
	"height" integer,
	"aspect" text DEFAULT 'other' NOT NULL,
	"sha256" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"asset_id" uuid,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "route" text;--> statement-breakpoint
ALTER TABLE "creative_inbox" ADD CONSTRAINT "creative_inbox_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_inbox" ADD CONSTRAINT "creative_inbox_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_inbox" ADD CONSTRAINT "creative_inbox_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_inbox" ADD CONSTRAINT "creative_inbox_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inbox_source_external_uq" ON "creative_inbox" USING btree ("brand_id","source","external_id");--> statement-breakpoint
CREATE INDEX "inbox_brand_status_idx" ON "creative_inbox" USING btree ("brand_id","status");