BEGIN;

CREATE ROLE hts_test_submitter LOGIN;
CREATE ROLE hts_test_beneficiary LOGIN;
CREATE ROLE hts_test_approver LOGIN;
CREATE ROLE hts_test_other_workspace LOGIN;
GRANT hts_finance_reader, hts_finance_submitter, hts_finance_approver TO hts_test_submitter;
GRANT hts_finance_reader, hts_finance_approver TO hts_test_beneficiary;
GRANT hts_finance_reader, hts_finance_approver TO hts_test_approver;
GRANT hts_finance_reader, hts_finance_submitter, hts_finance_approver TO hts_test_other_workspace;

INSERT INTO finance.workspace_actor VALUES
    ('00000000-0000-0000-0000-000000000001', 'hts_test_submitter'::regrole::oid,
        '00000000-0000-0000-0000-000000000011', true, true),
    ('00000000-0000-0000-0000-000000000001', 'hts_test_beneficiary'::regrole::oid,
        '00000000-0000-0000-0000-000000000012', false, true),
    ('00000000-0000-0000-0000-000000000001', 'hts_test_approver'::regrole::oid,
        '00000000-0000-0000-0000-000000000013', false, true),
    ('00000000-0000-0000-0000-000000000002', 'hts_test_other_workspace'::regrole::oid,
        '00000000-0000-0000-0000-000000000021', true, true);

CREATE FUNCTION pg_temp.expect_error(p_query text, p_state text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_query;
    RAISE EXCEPTION 'Expected SQLSTATE % for %', p_state, p_query;
EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state THEN
        RAISE;
    END IF;
END;
$$;

SET SESSION AUTHORIZATION hts_test_submitter;
DO $$
DECLARE
    w constant uuid := '00000000-0000-0000-0000-000000000001';
    k constant uuid := '00000000-0000-0000-0000-000000000031';
    b constant uuid := '00000000-0000-0000-0000-000000000012';
    lines constant finance.line[] := ARRAY[ROW('expense', 123), ROW('payable', -123)]::finance.line[];
    e uuid;
BEGIN
    e := finance.submit_entry(w, k, 'EUR', lines, b);
    IF e IS DISTINCT FROM finance.submit_entry(w, k, 'EUR', lines, b)
        OR (SELECT count(*) FROM finance.entry) <> 1
        OR EXISTS (SELECT FROM finance.approval) THEN
        RAISE EXCEPTION 'Submission retry or pending approval failed';
    END IF;
    PERFORM pg_temp.expect_error(format(
        'SELECT finance.submit_entry(%L, %L, %L, %L, %L)', w, k, 'USD', lines, b
    ), '22023');
    PERFORM pg_temp.expect_error(format('SELECT finance.approve_entry(%L, %L)', w, e), '42501');
    PERFORM pg_temp.expect_error(format('SELECT finance.submit_reversal(%L, %L, %L)', w, k, e), '22023');
    PERFORM pg_temp.expect_error(format(
        'SELECT finance.submit_entry(%L, gen_random_uuid(), %L, %L, %L)',
        w, 'EUR', ARRAY[ROW('expense', 123), ROW('payable', -122)]::finance.line[], b
    ), '23514');
    PERFORM pg_temp.expect_error(format(
        'SELECT finance.submit_entry(%L, gen_random_uuid(), %L, %L, %L)',
        w, 'EUR', ARRAY[ROW('expense', NULL), ROW('payable', -123)]::finance.line[], b
    ), '23514');
    PERFORM pg_temp.expect_error('UPDATE finance.entry SET currency = ''USD''', '42501');
    PERFORM pg_temp.expect_error('TRUNCATE finance.approval', '42501');
    PERFORM pg_temp.expect_error('SELECT * FROM finance.workspace_actor', '42501');
END;
$$;

SET SESSION AUTHORIZATION hts_test_beneficiary;
SELECT pg_temp.expect_error(
    (SELECT format('SELECT finance.approve_entry(%L, %L)', workspace_id, entry_id) FROM finance.entry),
    '42501'
);

SET SESSION AUTHORIZATION hts_test_approver;
SELECT finance.approve_entry(workspace_id, entry_id) FROM finance.entry;
SELECT finance.approve_entry(workspace_id, entry_id) FROM finance.entry;

SET SESSION AUTHORIZATION hts_test_other_workspace;
DO $$
BEGIN
    IF EXISTS (SELECT FROM finance.entry) OR EXISTS (SELECT FROM finance.approval) THEN
        RAISE EXCEPTION 'Tenant isolation failed';
    END IF;
    PERFORM pg_temp.expect_error(
        'SELECT finance.approve_entry(''00000000-0000-0000-0000-000000000001'', gen_random_uuid())', '42501'
    );
    PERFORM pg_temp.expect_error(
        'SELECT finance.submit_reversal(''00000000-0000-0000-0000-000000000001'', gen_random_uuid(), gen_random_uuid())',
        '42501'
    );
    PERFORM finance.submit_entry(
        '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000031', 'EUR',
        ARRAY[ROW('expense', 1), ROW('payable', -1)]::finance.line[],
        '00000000-0000-0000-0000-000000000021'
    );
END;
$$;

SET SESSION AUTHORIZATION hts_test_submitter;
DO $$
DECLARE
    k constant uuid := '00000000-0000-0000-0000-000000000032';
    original finance.entry;
    reversal_id uuid;
BEGIN
    SELECT * INTO STRICT original FROM finance.entry;
    reversal_id := finance.submit_reversal(original.workspace_id, k, original.entry_id);
    IF reversal_id IS DISTINCT FROM finance.submit_reversal(original.workspace_id, k, original.entry_id) THEN
        RAISE EXCEPTION 'Reversal retry failed';
    END IF;
    IF NOT EXISTS (
        SELECT FROM finance.entry
        WHERE entry_id = reversal_id AND reversal_of = original.entry_id
            AND currency = original.currency AND beneficiary_id = original.beneficiary_id
            AND lines = ARRAY[ROW('expense', -123), ROW('payable', 123)]::finance.line[]
    ) THEN
        RAISE EXCEPTION 'Reversal did not preserve and negate the original entry';
    END IF;
    PERFORM pg_temp.expect_error(format(
        'SELECT finance.submit_reversal(%L, gen_random_uuid(), %L)', original.workspace_id, original.entry_id
    ), '23505');
END;
$$;

SET SESSION AUTHORIZATION hts_test_approver;
SELECT finance.approve_entry(workspace_id, entry_id) FROM finance.entry WHERE reversal_of IS NOT NULL;
DO $$
BEGIN
    IF (SELECT count(*) FROM finance.approval WHERE
        approved_by = '00000000-0000-0000-0000-000000000013') <> 2 THEN
        RAISE EXCEPTION 'Expected one attributed approval per entry';
    END IF;
END;
$$;

RESET SESSION AUTHORIZATION;
SET ROLE hts_finance_owner;
DO $$
BEGIN
    IF EXISTS (SELECT FROM finance.entry) OR EXISTS (SELECT FROM finance.approval) THEN
        RAISE EXCEPTION 'Owner bypassed forced RLS';
    END IF;
    PERFORM pg_temp.expect_error('TRUNCATE finance.approval', '55000');
    PERFORM pg_temp.expect_error('UPDATE finance.entry SET currency = ''USD''', '55000');
END;
$$;
RESET ROLE;

ROLLBACK;
