-- PBI 549: the lease generation of the claim whose cell reported it stopped, under a pause, the kill switch or an
-- operator's stop, and kept its claim. That claim's lease running out isn't a cell death, so it doesn't count.
alter table run add column cell_stopped_generation integer;
