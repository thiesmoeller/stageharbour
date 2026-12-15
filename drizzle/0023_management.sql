CREATE UNIQUE INDEX stock_count_workspace_id ON stock_count (workspace_id, id);
--> statement-breakpoint
CREATE TABLE management_record (
  workspace_id uuid NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  record jsonb NOT NULL,
  id uuid GENERATED ALWAYS AS ((record->>'id')::uuid) STORED NOT NULL,
  revision integer GENERATED ALWAYS AS ((record->>'revision')::integer) STORED NOT NULL,
  user_id text GENERATED ALWAYS AS (record->>'userId') STORED,
  production_id uuid GENERATED ALWAYS AS ((record->>'productionId')::uuid) STORED,
  venue_id uuid GENERATED ALWAYS AS ((record->>'venueId')::uuid) STORED,
  scene_id uuid GENERATED ALWAYS AS ((record->>'sceneId')::uuid) STORED,
  export_id uuid GENERATED ALWAYS AS ((record->>'exportId')::uuid) STORED,
  part_id uuid GENERATED ALWAYS AS ((record->>'partId')::uuid) STORED,
  stock_id uuid GENERATED ALWAYS AS ((record->>'stockId')::uuid) STORED,
  count_id uuid GENERATED ALWAYS AS ((record->>'countId')::uuid) STORED,
  PRIMARY KEY (workspace_id, id),
  CONSTRAINT management_revision CHECK (revision > 0),
  CONSTRAINT management_user FOREIGN KEY (workspace_id, user_id) REFERENCES membership (workspace_id, user_id) ON DELETE CASCADE,
  CONSTRAINT management_production FOREIGN KEY (workspace_id, production_id) REFERENCES production (workspace_id, id),
  CONSTRAINT management_venue FOREIGN KEY (workspace_id, venue_id) REFERENCES venue (workspace_id, id),
  CONSTRAINT management_scene FOREIGN KEY (workspace_id, scene_id) REFERENCES scene (workspace_id, id),
  CONSTRAINT management_export FOREIGN KEY (workspace_id, export_id) REFERENCES construction_plan_revision (workspace_id, id),
  CONSTRAINT management_part FOREIGN KEY (workspace_id, part_id) REFERENCES part_definition (workspace_id, id),
  CONSTRAINT management_stock FOREIGN KEY (workspace_id, stock_id) REFERENCES stock_item (workspace_id, id),
  CONSTRAINT management_count FOREIGN KEY (workspace_id, count_id) REFERENCES stock_count (workspace_id, id)
);
--> statement-breakpoint
CREATE TABLE management_link (
  workspace_id uuid NOT NULL,
  source_id uuid NOT NULL,
  target_id uuid NOT NULL,
  PRIMARY KEY (workspace_id, source_id, target_id),
  CONSTRAINT management_source FOREIGN KEY (workspace_id, source_id) REFERENCES management_record (workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT management_target FOREIGN KEY (workspace_id, target_id) REFERENCES management_record (workspace_id, id)
);
--> statement-breakpoint
CREATE INDEX management_target_idx ON management_link (workspace_id, target_id);
