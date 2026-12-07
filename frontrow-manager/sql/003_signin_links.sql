-- Frontrow: one-click email sign-in for clients (Dec 7, 2026).
-- A third kind of one-time account link, 'signin': it signs the contact in
-- without a password (15 minutes, works once). Applied to MKC-Admin
-- (symbmscaajjmgywbifhv) on Dec 7, 2026.

alter table frontrow.account_tokens drop constraint account_tokens_purpose_check;
alter table frontrow.account_tokens add constraint account_tokens_purpose_check
  check (purpose in ('setup', 'reset', 'signin'));
