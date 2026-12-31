-- #1548: the on-hold and start-now labels as the factory last knew them on the item's issue. The scheduler writes a label
-- when it doesn't match the item's hold or its Start now, and a board poll that reads a label other than the one here
-- knows someone changed it on GitHub. False until the factory has seen or written it, so an item held before the labels
-- existed gets its label on the next tick, and a poll before that tick doesn't take the missing label for a release.
alter table item add column on_hold_label boolean not null default false;
alter table item add column start_now_label boolean not null default false;
-- #1548: when the factory last wrote each label on GitHub, so a poll that began before the write leaves the label it read
-- alone. Null when it never has.
alter table item add column on_hold_label_written_at timestamptz;
alter table item add column start_now_label_written_at timestamptz;
