-- Frontrow portfolio: each account's own private repository, and asking for a visual.
--
-- MK, Dec 22, 2026: "yes, private repo for each" (in c3jumpw, made by MKC Core
-- with GITHUB_REPOS_TOKEN; an account may bring its own instead) and a
-- "Needs a visual" tick that gives the creative assistant a Work task.
-- lib/portfolio-github.js, lib/portfolio.js.

-- A GitHub folder GitHub says is private: its files are copied into the
-- private bucket "portfolio". managed: MKC Core created the repository.
alter table frontrow.portfolio_sources add column if not exists private boolean not null default false;
alter table frontrow.portfolio_sources add column if not exists managed boolean not null default false;

-- A piece waiting for a picture, and the Work task asking for it. Saving a
-- picture on the piece clears it and marks the task done.
alter table frontrow.portfolio_items add column if not exists needs_visual boolean not null default false;
alter table frontrow.portfolio_items add column if not exists visual_item_id uuid references core.work_items (id) on delete set null;
create index if not exists portfolio_items_visual_idx on frontrow.portfolio_items (visual_item_id) where visual_item_id is not null;
