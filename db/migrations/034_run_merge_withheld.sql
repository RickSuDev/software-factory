-- PBI 985: set while the poller passes the run's PR over because the cell's last Definition of Done check at the PR's
-- head failed a line: the PR, the head and each failed line, which Floor shows under Waiting on you. The poller clears
-- it once no line fails at the PR's head.
alter table run add column merge_withheld jsonb;
