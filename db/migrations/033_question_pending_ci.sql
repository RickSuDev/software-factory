-- #941: the pending-CI question of PBI 234 names the wait it ended, {"stageId": "...", "sha": "...", "fixed": {...},
-- "seen": {...}}, with `fixed` and `seen` only at address (#808). The first claim after the question is answered gets
-- it back as its ciWait, so it reads CI on that commit instead of merging the base and waiting on a new CI run.
-- Null for every other question.
alter table question add column pending_ci jsonb;
