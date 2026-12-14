BEGIN;

CREATE ROLE hts_finance_owner NOLOGIN;
CREATE ROLE hts_finance_reader NOLOGIN;
CREATE ROLE hts_finance_submitter NOLOGIN;
CREATE ROLE hts_finance_approver NOLOGIN;
CREATE SCHEMA finance AUTHORIZATION hts_finance_owner;
SET LOCAL ROLE hts_finance_owner;

REVOKE ALL ON SCHEMA finance FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE USAGE ON TYPES FROM PUBLIC;

CREATE TABLE finance.workspace_actor (
    workspace_id uuid NOT NULL,
    database_role oid NOT NULL,
    actor_id uuid NOT NULL,
    may_submit boolean NOT NULL DEFAULT false,
    may_approve boolean NOT NULL DEFAULT false,
    PRIMARY KEY (workspace_id, database_role),
    UNIQUE (workspace_id, actor_id)
);

CREATE FUNCTION finance.workspace_access(p_workspace uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
    SELECT EXISTS (
        SELECT FROM finance.workspace_actor
        WHERE workspace_id = p_workspace AND database_role = session_user::regrole::oid
    );
$$;

CREATE FUNCTION finance.require_actor(p_workspace uuid, p_approve boolean)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
    v_actor uuid;
BEGIN
    SELECT actor_id INTO v_actor FROM finance.workspace_actor
    WHERE workspace_id = p_workspace AND database_role = session_user::regrole::oid
          AND CASE WHEN p_approve THEN may_approve ELSE may_submit END;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Finance workspace action denied' USING ERRCODE = '42501';
    END IF;
    RETURN v_actor;
END;
$$;

CREATE TYPE finance.line AS (
    account text,
    cents bigint
);

CREATE FUNCTION finance.valid_lines(p_lines finance.line[])
RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $$
    SELECT array_ndims(p_lines) = 1 AND array_lower(p_lines, 1) = 1
        AND count(*) >= 2
        AND count(DISTINCT account) >= 2
        AND count(*) FILTER (
            WHERE account IS NULL OR btrim(account) = '' OR cents IS NULL
                OR cents = 0 OR cents = '-9223372036854775808'::bigint
        ) = 0
        AND coalesce(sum(cents), 1) = 0
    FROM unnest(p_lines);
$$;

CREATE TABLE finance.entry (
    workspace_id uuid NOT NULL,
    entry_id uuid NOT NULL DEFAULT gen_random_uuid(),
    request_key uuid NOT NULL,
    currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    lines finance.line[] NOT NULL CHECK (finance.valid_lines(lines) IS TRUE),
    beneficiary_id uuid NOT NULL,
    submitted_by uuid NOT NULL,
    submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    reversal_of uuid,
    PRIMARY KEY (workspace_id, entry_id),
    UNIQUE (workspace_id, request_key),
    UNIQUE (workspace_id, reversal_of),
    FOREIGN KEY (workspace_id, reversal_of) REFERENCES finance.entry (workspace_id, entry_id)
);

CREATE TABLE finance.approval (
    workspace_id uuid NOT NULL,
    entry_id uuid NOT NULL,
    approved_by uuid NOT NULL,
    approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (workspace_id, entry_id),
    FOREIGN KEY (workspace_id, entry_id) REFERENCES finance.entry (workspace_id, entry_id)
);

ALTER TABLE finance.entry ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.entry FORCE ROW LEVEL SECURITY;
ALTER TABLE finance.approval ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.approval FORCE ROW LEVEL SECURITY;

CREATE POLICY workspace_entry ON finance.entry
    USING (finance.workspace_access(workspace_id))
    WITH CHECK (finance.workspace_access(workspace_id));
CREATE POLICY workspace_approval ON finance.approval
    USING (finance.workspace_access(workspace_id))
    WITH CHECK (finance.workspace_access(workspace_id));

CREATE FUNCTION finance.reject_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Finance records are append-only' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER immutable_entry BEFORE UPDATE OR DELETE OR TRUNCATE ON finance.entry
    FOR EACH STATEMENT EXECUTE FUNCTION finance.reject_change();
CREATE TRIGGER immutable_approval BEFORE UPDATE OR DELETE OR TRUNCATE ON finance.approval
    FOR EACH STATEMENT EXECUTE FUNCTION finance.reject_change();

CREATE FUNCTION finance.record_submission(
    p_workspace uuid, p_key uuid, p_currency text, p_lines finance.line[],
    p_beneficiary uuid, p_actor uuid, p_reversal uuid
)
RETURNS uuid
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
    v_entry finance.entry;
BEGIN
    INSERT INTO finance.entry (
        workspace_id, request_key, currency, lines, beneficiary_id, submitted_by, reversal_of
    ) VALUES (
        p_workspace, p_key, p_currency, p_lines, p_beneficiary, p_actor, p_reversal
    ) ON CONFLICT (workspace_id, request_key) DO NOTHING RETURNING * INTO v_entry;

    IF NOT FOUND THEN
        SELECT * INTO STRICT v_entry FROM finance.entry
        WHERE workspace_id = p_workspace AND request_key = p_key;
        IF v_entry.currency IS DISTINCT FROM p_currency
            OR v_entry.lines IS DISTINCT FROM p_lines
            OR v_entry.beneficiary_id IS DISTINCT FROM p_beneficiary
            OR v_entry.submitted_by IS DISTINCT FROM p_actor
            OR v_entry.reversal_of IS DISTINCT FROM p_reversal THEN
            RAISE EXCEPTION 'Request key already used for a different submission'
                USING ERRCODE = '22023';
        END IF;
    END IF;
    RETURN v_entry.entry_id;
END;
$$;

CREATE FUNCTION finance.submit_entry(
    p_workspace uuid, p_key uuid, p_currency text, p_lines finance.line[], p_beneficiary uuid
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
    RETURN finance.record_submission(
        p_workspace, p_key, p_currency, p_lines, p_beneficiary,
        finance.require_actor(p_workspace, false), NULL
    );
END;
$$;

CREATE FUNCTION finance.submit_reversal(p_workspace uuid, p_key uuid, p_original uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
    v_actor uuid := finance.require_actor(p_workspace, false);
    v_original finance.entry;
    v_lines finance.line[];
BEGIN
    SELECT entry.* INTO v_original
    FROM finance.entry JOIN finance.approval USING (workspace_id, entry_id)
    WHERE entry.workspace_id = p_workspace AND entry.entry_id = p_original
        AND entry.reversal_of IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Original approved entry not found' USING ERRCODE = '22023';
    END IF;

    SELECT array_agg(ROW(account, -cents)::finance.line ORDER BY ordinal) INTO v_lines
    FROM unnest(v_original.lines) WITH ORDINALITY AS line(account, cents, ordinal);

    RETURN finance.record_submission(
        p_workspace, p_key, v_original.currency, v_lines,
        v_original.beneficiary_id, v_actor, p_original
    );
END;
$$;

CREATE FUNCTION finance.approve_entry(p_workspace uuid, p_entry uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
    v_actor uuid := finance.require_actor(p_workspace, true);
    v_entry finance.entry;
    v_approver uuid;
BEGIN
    SELECT * INTO v_entry FROM finance.entry
    WHERE workspace_id = p_workspace AND entry_id = p_entry;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Finance entry not found' USING ERRCODE = '22023';
    END IF;
    IF v_actor IN (v_entry.submitted_by, v_entry.beneficiary_id) THEN
        RAISE EXCEPTION 'Approver must be independent of submitter and beneficiary'
            USING ERRCODE = '42501';
    END IF;

    INSERT INTO finance.approval (workspace_id, entry_id, approved_by)
    VALUES (p_workspace, p_entry, v_actor)
    ON CONFLICT (workspace_id, entry_id) DO NOTHING;

    IF NOT FOUND THEN
        SELECT approved_by INTO STRICT v_approver FROM finance.approval
        WHERE workspace_id = p_workspace AND entry_id = p_entry;
        IF v_approver <> v_actor THEN
            RAISE EXCEPTION 'Entry already approved' USING ERRCODE = '55000';
        END IF;
    END IF;
END;
$$;

GRANT USAGE ON SCHEMA finance TO hts_finance_reader, hts_finance_submitter, hts_finance_approver;
GRANT USAGE ON TYPE finance.line TO hts_finance_reader, hts_finance_submitter;
GRANT SELECT ON finance.entry, finance.approval TO hts_finance_reader;
GRANT EXECUTE ON FUNCTION finance.workspace_access(uuid) TO hts_finance_reader;
GRANT EXECUTE ON FUNCTION finance.submit_entry(uuid, uuid, text, finance.line[], uuid),
    finance.submit_reversal(uuid, uuid, uuid) TO hts_finance_submitter;
GRANT EXECUTE ON FUNCTION finance.approve_entry(uuid, uuid) TO hts_finance_approver;

COMMIT;
