-- #1620: whether an API key with no credit left, or at a spend limit, set the wait `resume_at` ends, rather than the
-- subscription's usage limit or a rate limit. A worker that starts with a subscription token and no API key ends only
-- these waits, and one that starts with the key alone ends the others. False for a wait set before this column, whose
-- cause isn't known.
alter table run add column resume_no_credit boolean not null default false;
