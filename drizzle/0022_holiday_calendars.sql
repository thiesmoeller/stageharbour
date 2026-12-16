ALTER TABLE "workspace_schedule" ADD COLUMN "holiday_calendars" jsonb DEFAULT '[]'::jsonb NOT NULL;
