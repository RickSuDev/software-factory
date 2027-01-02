-- #528: one row per readiness check of an item, with what it judged and why, so a later stage, the item page and the
-- Retro can trace why the item was let through or turned away. `criteria` holds {line, result, reason} for each dor.md
-- line, `acceptance_criteria` {text, canBeScenario, reason} for each of the item's own, as both read when they were
-- checked, `open_questions` the doubts left, and `other_failures` each engine rule or flag that failed beside the lines.
-- A passed verdict with no criteria entries is invalid, so the table turns it down.
create table readiness_record (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references item (id),
  checked_at timestamptz not null,
  verdict text not null check (verdict in ('passed', 'failed')),
  criteria jsonb not null,
  acceptance_criteria jsonb not null,
  open_questions jsonb not null,
  other_failures jsonb not null default '[]',
  constraint readiness_record_passed_has_criteria check (verdict <> 'passed' or jsonb_array_length(criteria) > 0)
);
create index readiness_record_item on readiness_record (item_id, checked_at);
grant select, insert on readiness_record to factory_app;
