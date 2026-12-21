-- Ladder content additions (README sections 7 and 14).
--
-- rejects: known wrong guesses per category. A guess that matches one, or is
-- a typo at least as close to one as to any answer, is wrong outright
-- instead of being offered as a near miss.
alter table category add column if not exists rejects text[] not null default '{}';

-- position: keeps each category's answers in the order the editor wrote them,
-- so the end-of-run reveal lists them the same way.
alter table answer add column if not exists position int not null default 0;
