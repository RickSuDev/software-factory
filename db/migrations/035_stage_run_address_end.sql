-- #545: how an address attempt's addresser ended, as its /stage report gave it. `finished` says whether it ended with the
-- stage's completion result, and `denied_tools` lists each tool call it was denied, as [{ tool, input }], each input cut
-- so a denied Write doesn't store its whole file. Both are null for any other stage's attempt.
alter table stage_run add column finished boolean;
alter table stage_run add column denied_tools jsonb;
