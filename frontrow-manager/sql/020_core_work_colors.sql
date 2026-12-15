-- 020: MKC Core — a color for each Work space, folder and list (project).
--
-- Applied with the My Work clean-up (Dec 15, 2026), on MK's go-ahead for the
-- build. Additive only: one nullable column on three tables. A list's status
-- colors were already in work_projects.statuses ([{ name, type, color }]).
--
-- Managers and super admins set them in Work (a space's or a list's Colors);
-- spaces' own color is for super admins. The sidebar, My Work and boards use
-- them to tell spaces and lists apart. Empty = the default grey.

alter table core.work_spaces add column if not exists color text check (color is null or color ~ '^#[0-9a-fA-F]{6}$');
alter table core.work_folders add column if not exists color text check (color is null or color ~ '^#[0-9a-fA-F]{6}$');
alter table core.work_projects add column if not exists color text check (color is null or color ~ '^#[0-9a-fA-F]{6}$');
