-- PBI 578: what a poll needs to list the changes short board reads missed. full_count is how many items the last read
-- that wasn't short of the board held, and short_cursor the cursor saved before the first short read since it. A read
-- that holds 90% or more of full_count again lists the opted-in items changed since short_cursor as well, and clears it.
alter table backlog_source add column full_count int;
alter table backlog_source add column short_cursor text;
