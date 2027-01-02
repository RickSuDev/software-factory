-- #371: each comment the factory took in for an item, by GitHub's own comment id, whether a board poll or a webhook
-- delivery brought it first. Whichever comes second finds the row and writes no comment command, so a comment is
-- applied once.
create table comment_command (
  item_id uuid not null references item (id) on delete cascade,
  comment_id text not null,
  taken_at timestamptz not null default clock_timestamp(),
  primary key (item_id, comment_id)
);

grant select, insert on comment_command to factory_app;

-- #371: when the latest poll that read every comment it had to on this board began reading them. Null when none has.
alter table backlog_source add column comments_read_at timestamptz;
