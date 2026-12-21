ALTER TABLE "api_token" ADD COLUMN "finance_scope" text DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE "api_token" ADD CONSTRAINT "api_token_finance_scope_valid" CHECK ("api_token"."finance_scope" in ('none', 'read', 'write'));
--> statement-breakpoint
ALTER TABLE "oauth_authorization_code" ADD COLUMN "finance_scope" text DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE "oauth_authorization_code" ADD CONSTRAINT "oauth_auth_code_finance_scope_valid" CHECK ("oauth_authorization_code"."finance_scope" in ('none', 'read', 'write'));
--> statement-breakpoint
ALTER TABLE "oauth_token" ADD COLUMN "finance_scope" text DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE "oauth_token" ADD CONSTRAINT "oauth_token_finance_scope_valid" CHECK ("oauth_token"."finance_scope" in ('none', 'read', 'write'));
--> statement-breakpoint
CREATE TABLE "finance_role_assignment" (
	"workspace_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"finance_role" text DEFAULT 'none' NOT NULL,
	"updated_by_user_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_role_assignment_workspace_id_user_id_pk" PRIMARY KEY("workspace_id","user_id"),
	CONSTRAINT "finance_role_valid" CHECK ("finance_role_assignment"."finance_role" in ('none', 'member', 'treasurer', 'auditor'))
);
--> statement-breakpoint
CREATE TABLE "finance_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"currency" text DEFAULT 'EUR' NOT NULL,
	"treasurer_name" text,
	"treasurer_user_id" text,
	"approval_threshold_cents" integer DEFAULT 5000 NOT NULL,
	"updated_by_user_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_settings_currency_eur" CHECK ("finance_settings"."currency" = 'EUR'),
	CONSTRAINT "finance_settings_threshold_nonneg" CHECK ("finance_settings"."approval_threshold_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "finance_member_dues" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"user_id" text,
	"schedule_member_id" text,
	"monthly_cents" integer DEFAULT 0 NOT NULL,
	"effective_from" text NOT NULL,
	"effective_to" text,
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_member_dues_cents_nonneg" CHECK ("finance_member_dues"."monthly_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "finance_recurring_cost" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"payee" text NOT NULL,
	"payer_name" text,
	"amount_cents" integer NOT NULL,
	"interval" text DEFAULT 'monthly' NOT NULL,
	"effective_from" text NOT NULL,
	"effective_to" text,
	"category" text DEFAULT 'other' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_recurring_cost_cents_pos" CHECK ("finance_recurring_cost"."amount_cents" > 0),
	CONSTRAINT "finance_recurring_cost_interval_valid" CHECK ("finance_recurring_cost"."interval" in ('monthly', 'quarterly', 'yearly')),
	CONSTRAINT "finance_recurring_cost_category_valid" CHECK ("finance_recurring_cost"."category" in ('storage', 'insurance', 'software', 'venue', 'other'))
);
--> statement-breakpoint
CREATE TABLE "finance_receipt" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"uploaded_by_user_id" text NOT NULL,
	"filename" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"storage_key" text NOT NULL,
	"encrypted" boolean DEFAULT false NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_receipt_size_valid" CHECK ("finance_receipt"."size_bytes" > 0 and "finance_receipt"."size_bytes" <= 10485760),
	CONSTRAINT "finance_receipt_media_valid" CHECK ("finance_receipt"."media_type" in ('application/pdf', 'image/png', 'image/jpeg'))
);
--> statement-breakpoint
CREATE TABLE "finance_entry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"entry_date" text NOT NULL,
	"kind" text NOT NULL,
	"direction" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"currency" text DEFAULT 'EUR' NOT NULL,
	"description" text NOT NULL,
	"counterparty" text,
	"period_month" text,
	"member_dues_id" uuid,
	"recurring_cost_id" uuid,
	"production_id" uuid,
	"receipt_id" uuid,
	"reverses_entry_id" uuid,
	"status" text NOT NULL,
	"submitted_by_user_id" text NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone,
	"rejection_reason" text,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_entry_amount_pos" CHECK ("finance_entry"."amount_cents" > 0),
	CONSTRAINT "finance_entry_direction_valid" CHECK ("finance_entry"."direction" in ('in', 'out')),
	CONSTRAINT "finance_entry_status_valid" CHECK ("finance_entry"."status" in ('pending_approval', 'posted', 'rejected')),
	CONSTRAINT "finance_entry_kind_valid" CHECK ("finance_entry"."kind" in ('dues', 'recurring_cost', 'reimbursement', 'production_income', 'production_expense', 'settlement', 'reversal'))
);
--> statement-breakpoint
CREATE TABLE "finance_audit_event" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"actor_user_id" text NOT NULL,
	"auth_channel" text NOT NULL,
	"token_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"summary" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"prev_hash" text NOT NULL,
	"entry_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_audit_event_id_unique" UNIQUE("id"),
	CONSTRAINT "finance_audit_channel_valid" CHECK ("finance_audit_event"."auth_channel" in ('session', 'mcp_pat', 'mcp_oauth'))
);
--> statement-breakpoint
ALTER TABLE "finance_role_assignment" ADD CONSTRAINT "finance_role_assignment_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "finance_role_assignment" ADD CONSTRAINT "finance_role_assignment_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "finance_settings" ADD CONSTRAINT "finance_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "finance_member_dues" ADD CONSTRAINT "finance_member_dues_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "finance_recurring_cost" ADD CONSTRAINT "finance_recurring_cost_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "finance_receipt" ADD CONSTRAINT "finance_receipt_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "finance_entry" ADD CONSTRAINT "finance_entry_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "finance_audit_event" ADD CONSTRAINT "finance_audit_event_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "finance_member_dues_ws_id" ON "finance_member_dues" USING btree ("workspace_id","id");
--> statement-breakpoint
CREATE INDEX "finance_member_dues_ws_idx" ON "finance_member_dues" USING btree ("workspace_id","active");
--> statement-breakpoint
CREATE UNIQUE INDEX "finance_recurring_cost_ws_id" ON "finance_recurring_cost" USING btree ("workspace_id","id");
--> statement-breakpoint
CREATE INDEX "finance_recurring_cost_ws_idx" ON "finance_recurring_cost" USING btree ("workspace_id","active");
--> statement-breakpoint
CREATE UNIQUE INDEX "finance_receipt_ws_id" ON "finance_receipt" USING btree ("workspace_id","id");
--> statement-breakpoint
CREATE INDEX "finance_receipt_ws_created_idx" ON "finance_receipt" USING btree ("workspace_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "finance_entry_ws_id" ON "finance_entry" USING btree ("workspace_id","id");
--> statement-breakpoint
CREATE UNIQUE INDEX "finance_entry_reverses_unique" ON "finance_entry" USING btree ("workspace_id","reverses_entry_id") WHERE "finance_entry"."reverses_entry_id" is not null;
--> statement-breakpoint
CREATE INDEX "finance_entry_ws_date_idx" ON "finance_entry" USING btree ("workspace_id","entry_date","created_at");
--> statement-breakpoint
CREATE INDEX "finance_entry_ws_status_idx" ON "finance_entry" USING btree ("workspace_id","status");
--> statement-breakpoint
CREATE INDEX "finance_entry_ws_prod_idx" ON "finance_entry" USING btree ("workspace_id","production_id");
--> statement-breakpoint
ALTER TABLE "finance_entry" ADD CONSTRAINT "finance_entry_member_dues_fk" FOREIGN KEY ("workspace_id","member_dues_id") REFERENCES "public"."finance_member_dues"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "finance_entry" ADD CONSTRAINT "finance_entry_recurring_fk" FOREIGN KEY ("workspace_id","recurring_cost_id") REFERENCES "public"."finance_recurring_cost"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "finance_entry" ADD CONSTRAINT "finance_entry_production_fk" FOREIGN KEY ("workspace_id","production_id") REFERENCES "public"."production"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "finance_entry" ADD CONSTRAINT "finance_entry_receipt_fk" FOREIGN KEY ("workspace_id","receipt_id") REFERENCES "public"."finance_receipt"("workspace_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "finance_audit_ws_seq_idx" ON "finance_audit_event" USING btree ("workspace_id","seq");
