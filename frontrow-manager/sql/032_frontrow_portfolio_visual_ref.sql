-- Frontrow portfolio: a visual that came from a repository.
--
-- A picture saved in an account's repository as "…-visual-<piece id>.png"
-- goes onto the piece that asked for it (lib/portfolio-github.js); this is
-- the file it came from ("owner/repo:path"), so it is never brought in again.
alter table frontrow.portfolio_items add column if not exists visual_ref text;
