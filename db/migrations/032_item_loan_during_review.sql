-- PBI 897: whether the slot loan an item's claim took was lent by a PR item waiting on a reviewer, not on CI. A lender
-- whose borrower hands back a recalled review loan takes back that slot even while a Start now cell over the limit
-- fills the count. A loan made while CI runs stays as under PBI 735: its lender waits for a free slot.
alter table item add column lent_during_review boolean not null default false;
