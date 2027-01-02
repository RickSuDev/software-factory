-- #597: what came of each split check, so Run detail's Readiness checks table can show it. split is
-- {"outcome": "proposed", "children": [<each proposed child's title>]}, {"outcome": "rejected", "reason"},
-- {"outcome": "no split"} or {"outcome": "no answer"}. Null on a judge call, on a call that rewrote an item or a
-- proposed child, and on a split check recorded before this migration.
alter table readiness_check add column split jsonb;
