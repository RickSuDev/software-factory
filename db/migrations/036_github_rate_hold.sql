-- #826: a hold GitHub announced when it refused a request for its rate limit, one row per tracker key: an installation's
-- id, or board:<login> for the owner's board token. The worker, the API and the cell API each write the holds GitHub
-- refused them with and read the others', so a retry-after one process was given holds every process's requests.
create table github_rate_hold (
  key text primary key,
  until timestamptz not null,
  remaining integer,
  "limit" integer
);
grant select, insert, update on github_rate_hold to factory_app;
