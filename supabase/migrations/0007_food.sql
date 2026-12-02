-- food comes back as an expense category (it was folded into "other" in 0003), and flights get one: the budget is
-- now the whole trip (flights, the stay, food, sights, getting around, shopping; lib/money.ts), so "I paid" on a
-- meal is food and the flights can be recorded as flights.
-- run once after 0006 in the supabase dashboard: SQL Editor -> New query -> paste -> Run. safe to run again.
--
-- until it is run, saving a food or flights expense fails with a message pointing here (lib/store.ts dbError); everything else
-- keeps working

alter table public.expenses drop constraint if exists expenses_category_check;
alter table public.expenses add constraint expenses_category_check check (category in ('flights', 'food', 'transport', 'activity', 'lodging', 'shopping', 'other'));
