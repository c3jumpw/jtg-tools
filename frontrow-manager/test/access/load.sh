#!/bin/sh
# Every sql/ file in order on a throwaway Postgres 16, then sql/058's checks, its undo, and the undo's proof.
# Needs PGHOST, PGPORT and PGUSER of a database server made for this. Never the live project.
#   sh test/access/load.sh [name of the database to make]
set -e
cd "$(dirname "$0")/../.."
db=${1:-core_access}
run() { psql -q -d "$1" -v ON_ERROR_STOP=1 -o /dev/null -1 -f "$2" 2>&1 | grep -v NOTICE || true; }
words="select proname || ' ' || md5(prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where nspname = 'core' and prokind = 'f' order by 1"
dropdb --if-exists --force "$db" 2>/dev/null; createdb "$db"
psql -q -d "$db" -c "alter database \"$db\" set hub.mk = '00000000-0000-4000-8000-000000000001'"
psql -q -d "$db" -v ON_ERROR_STOP=1 -f test/access/base.sql
for f in sql/0*.sql; do
  case $f in sql/058_*) psql -q -d "$db" -v ON_ERROR_STOP=1 -o /dev/null -f test/access/seed.sql; psql -d "$db" -Atc "$words" > /tmp/access.before ;; esac
  # pg_cron, pg_net and Vault are stand-ins here.
  sed -E 's/^create extension if not exists (pg_cron|pg_net|supabase_vault).*$//' "$f" > /tmp/access.sql
  psql -q -d "$db" -v ON_ERROR_STOP=1 -o /dev/null -1 -f /tmp/access.sql 2>/tmp/access.err || { echo "$f"; grep -m2 ERROR /tmp/access.err; exit 1; }
done
psql -d "$db" -Atc "$words" > /tmp/access.once
psql -q -d "$db" -v ON_ERROR_STOP=1 -1 -f sql/058_core_access_parts.sql 2>/dev/null
psql -d "$db" -Atc "$words" | cmp - /tmp/access.once && echo "Run twice: the same as once"
dropdb --if-exists --force "${db}_undo" 2>/dev/null; createdb -T "$db" "${db}_undo"
sed -n '/^-- UNDO/,$p' sql/058_core_access_parts.sql | tail -n +3 | sed 's/^--   \{0,1\}//' > /tmp/access.undo
psql -q -d "${db}_undo" -v ON_ERROR_STOP=1 -1 -f /tmp/access.undo
psql -d "${db}_undo" -Atc "$words" | cmp - /tmp/access.before && echo "Undone: every function is word for word what it was"
psql -q -d "$db" -v ON_ERROR_STOP=1 -f test/access/check-058.sql | grep "SWITCHES OK"
