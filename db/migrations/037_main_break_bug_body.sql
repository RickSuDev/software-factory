-- #1185: the body the factory filed the break's bug item with. While the item's body on the board is still this one,
-- the readiness gate passes it without the judge. Null for a bug item filed before this column existed, which the
-- judge reads as any other item.
alter table main_break add column bug_body text;
