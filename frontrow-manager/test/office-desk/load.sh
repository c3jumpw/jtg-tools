#!/bin/sh
# Checks sql/012, 017 and 025 on a throwaway local Postgres 16, never on MKC-Admin.
# Run from this folder: PGHOST=<socket dir> PGPORT=<port> PGUSER=postgres sh load.sh
# It makes a database "office_desk_check" with stand-ins for what 007-010 need,
# applies 007, 009, 010, 012, 016, 017 and 025, then runs check-012.sql,
# check-017.sql and check-025.sql (each ends "ALL OK").
set -e
S="psql -v ON_ERROR_STOP=1 -q"
$S -d postgres -c "drop database if exists office_desk_check" -c "create database office_desk_check"
$S -d office_desk_check -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon; create role authenticated; create role service_role; end if; end \$\$"
for f in stub.sql ../../sql/007_core_work_mirror.sql ../../sql/009_core_work_space.sql ../../sql/010_core_sales_first.sql ../../sql/012_core_office_desk.sql ../../sql/016_core_office_switch.sql ../../sql/017_core_office_repeat.sql ../../sql/025_core_office_feed.sql; do
  $S -d office_desk_check -f "$f" 2>&1 | grep -v NOTICE || true
done
$S -d office_desk_check -f check-012.sql 2>&1 | grep -v "skipping"
$S -d office_desk_check -f check-017.sql 2>&1 | grep -v "skipping"
$S -d office_desk_check -f check-025.sql 2>&1 | grep -v "skipping"
