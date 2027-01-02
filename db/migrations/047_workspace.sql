-- #447: a Workspace is a named set of repos the factory takes PBIs from, with one PBI source. source_value is a board's
-- address or a label, and null for 'all', every issue with the factory's opt-in label.
create table workspace (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  source_kind text not null check (source_kind in ('board', 'label', 'all')),
  source_value text,
  created_at timestamptz not null default now(),
  check ((source_kind = 'all') = (source_value is null))
);
-- An item's page names its Workspace by name, so two can't share one, in any letter case.
create unique index workspace_name on workspace (lower(name));

-- A repo can be in any number of Workspaces.
create table workspace_repo (
  workspace_id uuid not null references workspace (id),
  repo_id uuid not null references repo (id),
  added_at timestamptz not null default now(),
  primary key (workspace_id, repo_id)
);

-- Which Workspaces' PBI sources matched an issue at the last poll. Each repo in a Workspace has one backlog_source row
-- of its own, with the adapter 'github-repo', so an issue is one item however many Workspaces match it, and issues with
-- the same number in two repos are two. missed marks an issue one read of its board left out; a second takes the row away.
create table workspace_match (
  source_id uuid not null references backlog_source (id),
  external_id text not null,
  workspace_id uuid not null references workspace (id),
  matched_at timestamptz not null default clock_timestamp(),
  missed boolean not null default false,
  primary key (source_id, external_id, workspace_id)
);

-- The Workspace whose claim of the item came first. It owns the item until the issue closes, which sets
-- workspace_released_at, and another Workspace can claim the item after that. workspace_label is the label the item was
-- taken by. The owned item is withdrawn once its issue loses that label, whatever the Workspace's source is by then.
alter table item add column workspace_id uuid references workspace (id);
alter table item add column workspace_label text;
alter table item add column workspace_released_at timestamptz;

grant select, insert, update, delete on workspace, workspace_repo, workspace_match to factory_app;
