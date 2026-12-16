BEGIN;

CREATE ROLE hts_finance_planner NOLOGIN;
SET LOCAL ROLE hts_finance_owner;

CREATE TABLE finance.production_plan (
    workspace_id uuid NOT NULL,
    production_id uuid NOT NULL,
    revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
    plan jsonb NOT NULL CHECK (
        jsonb_typeof(plan) = 'object' AND (jsonb_typeof(plan->'name') = 'string') IS TRUE
    ),
    updated_by uuid NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id, production_id)
);

ALTER TABLE finance.production_plan ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.production_plan FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_production_plan ON finance.production_plan
    USING (finance.workspace_access(workspace_id))
    WITH CHECK (finance.workspace_access(workspace_id));

CREATE FUNCTION finance.lock_planning_actor(p_workspace uuid, p_actor uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
    PERFORM 1 FROM finance.workspace_actor
    WHERE workspace_id = p_workspace AND database_role = session_user::regrole::oid
        AND actor_id = p_actor
    FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Production planning access denied' USING ERRCODE = '42501';
    END IF;
END;
$$;

CREATE FUNCTION finance.list_production_plans(p_workspace uuid, p_actor uuid)
RETURNS TABLE (id uuid, revision text, name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
    PERFORM finance.lock_planning_actor(p_workspace, p_actor);
    RETURN QUERY
    SELECT production.production_id, production.revision::text, production.plan->>'name'
    FROM finance.production_plan AS production
    WHERE production.workspace_id = p_workspace
    ORDER BY production.updated_at DESC, production.production_id;
END;
$$;

CREATE FUNCTION finance.read_production_plan(p_workspace uuid, p_actor uuid, p_production uuid)
RETURNS TABLE (revision text, plan jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
    PERFORM finance.lock_planning_actor(p_workspace, p_actor);
    RETURN QUERY
    SELECT production.revision::text, production.plan
    FROM finance.production_plan AS production
    WHERE production.workspace_id = p_workspace AND production.production_id = p_production;
END;
$$;

CREATE FUNCTION finance.save_production_plan(
    p_workspace uuid, p_actor uuid, p_production uuid, p_revision bigint, p_plan jsonb
)
RETURNS TABLE (revision text, plan jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
    PERFORM finance.lock_planning_actor(p_workspace, p_actor);
    IF p_revision = 0 THEN
        RETURN QUERY
        INSERT INTO finance.production_plan AS production (workspace_id, production_id, revision, plan, updated_by)
        VALUES (p_workspace, p_production, 1, p_plan, p_actor)
        ON CONFLICT (workspace_id, production_id) DO NOTHING
        RETURNING production.revision::text, production.plan;
    ELSE
        RETURN QUERY
        UPDATE finance.production_plan AS production
        SET revision = production.revision + 1, plan = p_plan, updated_by = p_actor, updated_at = clock_timestamp()
        WHERE production.workspace_id = p_workspace AND production.production_id = p_production
            AND production.revision = p_revision AND p_revision < 9007199254740991
        RETURNING production.revision::text, production.plan;
    END IF;
END;
$$;

GRANT USAGE ON SCHEMA finance TO hts_finance_planner;
GRANT EXECUTE ON FUNCTION finance.list_production_plans(uuid, uuid),
    finance.read_production_plan(uuid, uuid, uuid),
    finance.save_production_plan(uuid, uuid, uuid, bigint, jsonb) TO hts_finance_planner;

COMMIT;
