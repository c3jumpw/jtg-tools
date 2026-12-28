#!/bin/sh
# Checks sql/060 (what counts as a big project, and suggesting one) on a throwaway local Postgres 16, never on MKC-Admin.
# Run from this folder: PGHOST=<socket dir> PGPORT=<port> PGUSER=postgres sh load.sh
# It makes a database "big_projects_check" with invented people, applies Core's own migrations it rests on
# (the hub, sql/033, and what that needs) and 060 twice, then runs check-060.sql, which ends "ALL OK".
set -e
S="psql -v ON_ERROR_STOP=1 -q"
export PGOPTIONS="-c client_min_messages=warning"
$S -d postgres -c "drop database if exists big_projects_check" -c "create database big_projects_check"
$S -d big_projects_check -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon; create role authenticated; create role service_role; end if; end \$\$"
$S -d big_projects_check -f ../office-desk/stub.sql -f stub.sql
export PGOPTIONS="-c client_min_messages=warning -c hub.mk=b0000000-0000-4000-8000-000000000001"
for n in 007 009 010 011 012 013 014 015 016 017 018 019 020 021 022 024 025 026 027 028 029 033 034 052 060 060; do
  for f in ../../sql/${n}_*.sql; do $S -d big_projects_check -f "$f" > /dev/null; done
done
$S -d big_projects_check -f check-060.sql
