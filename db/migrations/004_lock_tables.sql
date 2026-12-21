-- Only the owner role, which the game and the workflows connect as, may touch
-- the tables (docs/operations.md, "Database access").
--
-- Neon's Data API is a second, public way into the database. The game does not
-- use it. Switching it on gives the role "authenticated" full access to every
-- table in the public schema. Row-level security without any policy hides all
-- rows from every role except the owner, and the grants are taken back as well.
alter table ladder enable row level security;
alter table category enable row level security;
alter table answer enable row level security;
alter table player enable row level security;
alter table run enable row level security;

do $$
declare
  r text;
begin
  foreach r in array array['authenticated', 'anonymous'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
      execute format('revoke all on all sequences in schema public from %I', r);
      execute format('alter default privileges in schema public revoke all on tables from %I', r);
      execute format('alter default privileges in schema public revoke all on sequences from %I', r);
    end if;
  end loop;
end
$$;
