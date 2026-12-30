-- #1346: each claim of a Retro no issue covers is checked before it is filed. A retro_check row keeps what the check
-- answered, by the claim's place in the Retro's list, so no claim is checked twice, and the item page shows why a claim
-- that is wrong, already done or not shown to hold wasn't filed. A check that failed writes no row.
create table retro_check (
  retro_id uuid not null references retro (id) on delete cascade,
  improvement int not null,
  verdict text not null check (verdict in ('holds', 'wrong', 'already done', 'can''t tell')),
  evidence text not null,
  checked_at timestamptz not null,
  primary key (retro_id, improvement)
);

grant select, insert on retro_check to factory_app;
