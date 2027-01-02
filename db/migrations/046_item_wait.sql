-- #603: why an item that was ready for its next stage wasn't claimed. One row per reason, over one unbroken stretch of
-- ticks: from the first tick that found it until the tick that found another, or until the item was claimed or stopped
-- being ready. `stage_id` is the stage the item waited for, and `to_at` is null while the reason still holds the item, so
-- an item has one open row at most.
create table item_wait (
  id bigint generated always as identity primary key,
  item_id uuid not null references item (id) on delete cascade,
  stage_id text not null,
  reason text not null,
  from_at timestamptz not null,
  to_at timestamptz check (to_at >= from_at)
);
create unique index item_wait_open on item_wait (item_id) where to_at is null;
create index item_wait_item on item_wait (item_id, from_at);

grant select, insert, update on item_wait to factory_app;
