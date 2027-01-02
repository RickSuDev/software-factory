-- #524: what a Red attempt cost beside its tokens, so a later Retro can tell whether the red brief helped. `test_runs` is
-- how many commands its agent ran that execute scenarios or unit tests, a dry run not counted, and `wall_ms` the
-- attempt's wall time in milliseconds on the cell's clock. Null on an attempt that reported neither.
alter table stage_run add column test_runs int;
alter table stage_run add column wall_ms int;
