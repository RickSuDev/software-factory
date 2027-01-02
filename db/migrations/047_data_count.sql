-- #1731: when the count of a data collection PBI's data started: the poll that first found the PBI Done and its merge in
-- the commit the factory runs. No row means that nothing counts yet. repo is in lower case, as GitHub ignores case.
-- A PBI closed before it was finished loses its row once it's open again, hence the delete.
-- What's counted is read from stage_run and event, so no count is kept here.
create table data_count (
  source_id uuid not null references backlog_source (id) on delete cascade,
  repo text not null,
  external_id text not null,
  since timestamptz not null,
  primary key (source_id, repo, external_id)
);
grant select, insert, delete on data_count to factory_app;

-- #1731: the closed data collection PBIs the item waits on whose data isn't all in, as the last poll counted it: an array
-- of {"externalId", "repo", "have", "need", "what"}. An item with any isn't claimed.
alter table item add column waits_for_data jsonb not null default '[]';

-- #1731: whether the item's issue carries the data-collection label and the last poll that read it found no amount in
-- an "Enough data" section.
alter table item add column no_data_amount boolean not null default false;
