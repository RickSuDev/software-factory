-- #1703: true from when a claim at PR review sent the run to address first, for a trusted person's open thread, until an
-- attempt at address, open-pr or pr-review starts. While it's true, GET /context hands address what the last PR review
-- attempt carried, on each read, and nothing of an older address attempt.
alter table run add column address_first boolean not null default false;
