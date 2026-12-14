BEGIN;

SET LOCAL ROLE hts_finance_owner;

CREATE FUNCTION finance.lock_journal_actor(p_workspace uuid, p_actor uuid, p_approve boolean, p_beneficiary uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
    -- Pin the mapping through the application transaction. The original journal functions
    -- still enforce permissions and derive attribution from session_user on every write.
    PERFORM 1 FROM finance.workspace_actor
    WHERE workspace_id = p_workspace AND database_role = session_user::regrole::oid
        AND actor_id = p_actor
        AND CASE WHEN p_approve THEN may_approve ELSE may_submit END
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Finance workspace action denied' USING ERRCODE = '42501';
    END IF;
    IF p_beneficiary IS NOT NULL THEN
        PERFORM 1 FROM finance.workspace_actor
        WHERE workspace_id = p_workspace AND actor_id = p_beneficiary
        FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Finance workspace action denied' USING ERRCODE = '42501';
        END IF;
    END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION finance.lock_journal_actor(uuid, uuid, boolean, uuid)
    TO hts_finance_submitter, hts_finance_approver;

COMMIT;
