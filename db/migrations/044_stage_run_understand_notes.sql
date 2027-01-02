-- #1535: the last message of a passed Understand attempt, whole, where `message` keeps only its first 500 characters. The
-- next claim's context hands the newest passed attempt's on, and the self-reviewer's brief holds them. Null on every other
-- attempt, and on one that passed before this column existed.
alter table stage_run add column understand_notes text;
