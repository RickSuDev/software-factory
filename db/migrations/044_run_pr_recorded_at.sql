-- #1638: when the run's present PR was first recorded, so /context can tell a cell that the PR was opened after the run's
-- last address attempt, as one opened after a person closed the PR address worked on. Null for a run whose PR was
-- recorded before this column, which then reads as the PR its address attempts worked on.
alter table run add column pr_recorded_at timestamptz;
