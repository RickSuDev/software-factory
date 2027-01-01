-- #755: when the owner last set the item's priority on its page, so a poll that read the board before that leaves the
-- priority alone. Null when nobody has.
alter table item add column priority_set_at timestamptz;
