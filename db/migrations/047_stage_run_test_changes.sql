-- #536: the test files an ended Red or Green attempt changed, committed or left uncommitted, as its /stage report gave them, each as
-- { path, change }, `change` one of added, modified and deleted. A Green attempt's also hold `explained`, whether its
-- final message holds the file's whole path. Run detail lists a Green attempt's files that no Red attempt of the item
-- added or modified. Null on any other stage's attempt, and on one whose cell never reported them.
alter table stage_run add column test_changes jsonb;
