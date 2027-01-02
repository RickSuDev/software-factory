-- #526: what a readiness check that passed had judged, so the same check isn't sent again while nothing it reads has
-- changed. judged_sha is the SHA-256 of what the judge read, and reply is the judge's answer, which the gate reads again
-- in place of a new one. Both are null on a check that didn't pass, on a split check, on a check of a proposed child,
-- and on a check recorded before this migration. They're set once the gate has read the reply, after the row is written,
-- so the app may update these two columns and no other.
alter table readiness_check add column judged_sha text, add column reply text;
grant update (judged_sha, reply) on readiness_check to factory_app;
