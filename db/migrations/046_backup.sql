-- #1732: the folder the daily backup is written to, a runtime setting on the Configuration page. Null while none is set,
-- and then no backup runs.
alter table wip_policy add column backup_folder text;
-- Each try at a backup. `folder` and `file` name the finished backup it was to become, and while it's written the file is
-- called `file` with ".partial" after it. `outcome` is null while the try runs, then 'good' or 'failed', with the reason.
-- `removed_at` is when the factory deleted what the try left in the folder: an older good backup, or a partial file. The
-- factory deletes no file that no row here names.
create table backup_try (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null,
  finished_at timestamptz,
  outcome text check (outcome in ('good', 'failed')),
  reason text,
  folder text not null,
  file text not null,
  size bigint,
  removed_at timestamptz
);
grant select, insert, update on backup_try to factory_app;
