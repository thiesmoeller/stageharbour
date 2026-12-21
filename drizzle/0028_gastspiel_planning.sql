CREATE TABLE "venue_financial_conditions" (
	"workspace_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"max_seats_override" integer,
	"terms" jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"updated_by_user_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_financial_conditions_workspace_id_venue_id_pk" PRIMARY KEY("workspace_id","venue_id"),
	CONSTRAINT "venue_fin_cond_seats_pos" CHECK ("venue_financial_conditions"."max_seats_override" is null or ("venue_financial_conditions"."max_seats_override" >= 1 and "venue_financial_conditions"."max_seats_override" <= 20000))
);
--> statement-breakpoint
CREATE TABLE "production_royalty_terms" (
	"workspace_id" uuid NOT NULL,
	"production_id" uuid NOT NULL,
	"royalty" jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"updated_by_user_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "production_royalty_terms_workspace_id_production_id_pk" PRIMARY KEY("workspace_id","production_id")
);
--> statement-breakpoint
CREATE TABLE "gastspiel_scenario" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"production_id" uuid NOT NULL,
	"venue_id" uuid,
	"venue_name" text NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'evaluating' NOT NULL,
	"performances_count" integer DEFAULT 1 NOT NULL,
	"rental_days" integer DEFAULT 1 NOT NULL,
	"max_seats" integer NOT NULL,
	"complimentary_seats_per_show" integer DEFAULT 0 NOT NULL,
	"expected_paid_per_show" integer NOT NULL,
	"ticket_price_cents" integer NOT NULL,
	"terms" jsonb NOT NULL,
	"royalty" jsonb NOT NULL,
	"transport_cents" integer DEFAULT 0 NOT NULL,
	"extra_costs_cents" integer DEFAULT 0 NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"updated_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gastspiel_status_valid" CHECK ("gastspiel_scenario"."status" in ('draft', 'evaluating', 'viable', 'declined', 'confirmed')),
	CONSTRAINT "gastspiel_seats_pos" CHECK ("gastspiel_scenario"."max_seats" >= 1 and "gastspiel_scenario"."max_seats" <= 20000)
);
--> statement-breakpoint
ALTER TABLE "venue_financial_conditions" ADD CONSTRAINT "venue_financial_conditions_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "venue_financial_conditions" ADD CONSTRAINT "venue_fin_cond_venue_fk" FOREIGN KEY ("workspace_id","venue_id") REFERENCES "public"."venue"("workspace_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "production_royalty_terms" ADD CONSTRAINT "production_royalty_terms_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "production_royalty_terms" ADD CONSTRAINT "prod_royalty_prod_fk" FOREIGN KEY ("workspace_id","production_id") REFERENCES "public"."production"("workspace_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gastspiel_scenario" ADD CONSTRAINT "gastspiel_scenario_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gastspiel_scenario" ADD CONSTRAINT "gastspiel_prod_fk" FOREIGN KEY ("workspace_id","production_id") REFERENCES "public"."production"("workspace_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gastspiel_scenario" ADD CONSTRAINT "gastspiel_venue_fk" FOREIGN KEY ("workspace_id","venue_id") REFERENCES "public"."venue"("workspace_id","id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "gastspiel_scenario_ws_prod_idx" ON "gastspiel_scenario" USING btree ("workspace_id","production_id");
