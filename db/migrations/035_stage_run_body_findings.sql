-- #1075: a failed Open PR attempt that went back to Green on a failed Definition of Done line about the branch, while
-- lines about the PR body failed too: those lines' findings, ["..."]. The next claim's context hands them back, so Open
-- PR's next brief holds them even when a new claim starts between the pass back to Green and that Open PR. Null for
-- every other attempt.
alter table stage_run add column body_findings jsonb;
