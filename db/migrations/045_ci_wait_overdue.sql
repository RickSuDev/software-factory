-- #893: a Queued item whose CI wait has ended and that a scheduler tick didn't claim. `wait_event` is the `ci_pending`
-- transition that began the wait and `sha` the commit it waits on, so a row with another one of either is a past wait's.
-- `ended_at` is when the wait ended, set once per wait, as its one `ci_wait_overdue` event says. `reasons` is what held
-- the item back at the latest tick, which Floor shows.
create table ci_wait_overdue (
  item_id uuid primary key references item (id) on delete cascade,
  wait_event uuid not null,
  sha text not null,
  ended_at timestamptz not null,
  reasons text[] not null
);
-- The services connect as factory_app. Every read of the waits joins head_wait, and the same tick reads main_break and
-- main_rerun, which their own migrations never granted, so the grant on the new table alone wouldn't let it report a wait.
grant select, insert, update on ci_wait_overdue, head_wait, main_break to factory_app;
grant select, insert, update, delete on main_rerun to factory_app;
