-- #1733: whether the item's issue carries the board's "data-collection" label, in any letter case, as the poller last
-- read it. Only the item's own label counts. False until a poll has read it.
alter table item add column data_collection_label boolean not null default false;
