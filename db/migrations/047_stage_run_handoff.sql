-- #522: what a stopped or failed Green attempt left for the next one, as its closing /stage report gave it: its test
-- runs' output, each marked finished or cut off, with the scenarios it says passed and failed, and its last progress
-- notes, as { attempt, runs: [{ command, output, ended, passed, failed, artifact }], progressNotes }. Null on any other
-- attempt, and on one whose agent never ran.
alter table stage_run add column handoff jsonb;
