-- Players no longer choose a name: each player gets a random, unique name
-- (README section 10). Two players can never share one.
create unique index if not exists player_display_name_key on player (display_name);
