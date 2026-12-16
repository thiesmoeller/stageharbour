#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
temporary="$(mktemp -d /tmp/hts-finance-test.XXXXXXXX)"
pg_bin="${PG_BIN:-$(pg_config --bindir)}"
cleanup() {
  "$pg_bin/pg_ctl" -D "$temporary/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf -- "$temporary"
}
trap cleanup EXIT

mkdir "$temporary/socket"
"$pg_bin/initdb" -D "$temporary/data" -U finance_admin --auth=trust --no-locale >/dev/null
"$pg_bin/pg_ctl" -D "$temporary/data" -l "$temporary/postgres.log" \
  -o "-c listen_addresses='' -c unix_socket_directories=$temporary/socket" -w start >/dev/null || { cat "$temporary/postgres.log" >&2; exit 1; }
"$pg_bin/psql" -X --set=ON_ERROR_STOP=1 -h "$temporary/socket" -U finance_admin -d postgres \
  -f finance/001_journal.sql -f finance/journal.test.sql -f finance/002_journal_adapter.sql \
  -f finance/003_production_plans.sql >/dev/null
FINANCE_TEST_SOCKET="$temporary/socket" node --import tsx --test tests/finance/*.integration.ts
