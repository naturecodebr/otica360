#!/usr/bin/env bash
# Aplica todas as migrations num Postgres LOCAL descartável e roda os
# testes SQL de supabase/tests/*_test.sql. Nada toca a nuvem.
# Uso: PGURL=postgres://postgres@localhost:5432/postgres supabase/tests/run_local.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
PGURL="${PGURL:-postgres://postgres@localhost:5432/postgres}"
DB="otica360_test_$$"
psql "$PGURL" -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE $DB"
trap 'psql "$PGURL" -q -c "DROP DATABASE IF EXISTS $DB" >/dev/null' EXIT
TEST_URL="${PGURL%/*}/$DB"
psql "$TEST_URL" -v ON_ERROR_STOP=1 -q -f supabase/tests/supabase_shim.sql
for f in supabase/migrations/*.sql; do
  echo "== $f"
  if ! out=$(psql "$TEST_URL" -v ON_ERROR_STOP=1 -q -f "$f" 2>&1); then
    echo "$out"; echo "FALHOU: $f"; exit 1
  fi
done
status=0
for t in supabase/tests/*_test.sql; do
  echo "== $t"
  if ! psql "$TEST_URL" -v ON_ERROR_STOP=1 -q -t -o /dev/null -f "$t"; then status=1; fi
done
exit $status
