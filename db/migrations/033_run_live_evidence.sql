-- PBI 960: the live evidence a merged item's PR names in its "Live evidence" section, set once CI passed on main. While
-- it's set the item stays Accepted until the running factory, on a commit that contains the merge, shows it.
alter table run add column live_evidence jsonb;
-- When the running factory was first seen running a commit that contains the merge, which live_evidence_hours counts from.
alter table run add column live_evidence_since timestamptz;
-- Set once the evidence hasn't shown live_evidence_hours after that: the check, what the factory found and the commit
-- it runs, which Floor shows under Waiting on you.
alter table run add column live_evidence_overdue jsonb;
