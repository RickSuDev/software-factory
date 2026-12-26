-- #1076: the package cache each repo's cells start from: the volume it's on, and the newest commit on main whose
-- lockfiles match it. The worker keeps it here rather than in memory, so a restart keeps the filled cache: its first
-- poll compares lockfiles from the recorded commit, and refills only when one changed.
create table setup_cache (
  repo text primary key,
  sha text not null,
  volume text not null,
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on setup_cache to factory_app;
