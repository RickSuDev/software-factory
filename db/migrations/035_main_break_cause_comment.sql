-- #1058: set when a break on main cleared with no change of its bug item merged, as when a re-run of the broken commit
-- or CI on a later commit passed. The scheduler then comments once on the bug item's issue, naming the commit main is
-- green at and saying the cause still stands, and clears it. Breaks cleared before this column existed owe no comment.
alter table main_break add column cause_comment_due boolean not null default false;
