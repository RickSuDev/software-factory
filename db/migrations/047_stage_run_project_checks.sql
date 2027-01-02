-- #534: each run of the repo's project-wide checks in a Green attempt, in order, as [{ result, ms }]: whether every check
-- passed, and how long the run took on the cell's clock, so a later Retro can tell whether a full suite run was saved.
-- Null on an attempt that ran none.
alter table stage_run add column project_checks jsonb;
