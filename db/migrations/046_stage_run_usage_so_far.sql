-- #1525: the tokens and cost a running attempt's cell last reported, across all its agent calls, one still in progress
-- included. They stand apart from tokens_in, tokens_out and cost_usd, which stay 0 while the attempt runs, until the
-- factory closes the attempt as stopped and records them. Null on an attempt whose cell has reported none.
-- cost_partial_so_far is true when that cost leaves out tokens of a model with no known API rates.
alter table stage_run add column tokens_in_so_far int;
alter table stage_run add column tokens_out_so_far int;
alter table stage_run add column cost_usd_so_far numeric;
alter table stage_run add column cost_partial_so_far boolean;
