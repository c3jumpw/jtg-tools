#!/bin/sh
# Checks sql/051 (Team Chat) 053 (wake-ups), 054 (one look) 057 (reactions, who's here) and 059 (Duet wakes Pam) on a throwaway local Postgres 16, never on MKC-Admin.
# Run from this folder: PGHOST=<socket dir> PGPORT=<port> PGUSER=postgres sh load.sh
# It makes a database "team_chat_check" with invented people, applies 051 twice (it may be run again),
# then runs check-051.sql, which ends "ALL OK".
# With ROUTES=1 it also runs test/chat.test.js on the real functions.
set -e
S="psql -v ON_ERROR_STOP=1 -q"
$S -d postgres -c "drop database if exists team_chat_check" -c "create database team_chat_check"
$S -d team_chat_check -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon; create role authenticated; create role service_role; end if; end \$\$"
export PGOPTIONS="-c client_min_messages=warning"
$S -d team_chat_check -f stub.sql
$S -d team_chat_check -f ../../sql/051_core_team_chat.sql
$S -d team_chat_check -f ../../sql/051_core_team_chat.sql
PGOPTIONS="" $S -d team_chat_check -f check-051.sql
$S -d team_chat_check -f ../../sql/053_core_wake_ups.sql
$S -d team_chat_check -f ../../sql/053_core_wake_ups.sql
PGOPTIONS="" $S -d team_chat_check -f check-053.sql
$S -d team_chat_check -f ../../sql/054_core_chat_for_me.sql
PGOPTIONS="" $S -d team_chat_check -f check-054.sql
$S -d team_chat_check -f ../../sql/057_core_chat_reactions.sql
$S -d team_chat_check -f ../../sql/057_core_chat_reactions.sql
PGOPTIONS="" $S -d team_chat_check -f check-057.sql
$S -d team_chat_check -f ../../sql/059_core_duet_wakes_pam.sql
$S -d team_chat_check -f ../../sql/059_core_duet_wakes_pam.sql
PGOPTIONS="" $S -d team_chat_check -f check-059.sql
# The route tests again, on these real functions instead of the stand-ins (test/fake-chat.js).
[ -z "$ROUTES" ] || (cd ../.. && CHAT_DB=1 node --test test/chat.test.js)
