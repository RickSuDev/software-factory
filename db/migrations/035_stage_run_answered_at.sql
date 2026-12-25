-- #1102: set on an attempt whose agent's brief carried the owner's answer to a Needs-input question: when the owner
-- answered. The cell API hands the newest answer to each claim's context until an attempt that carried it passes.
alter table stage_run add column answered_at timestamptz;
