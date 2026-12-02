-- food comes back as an expense category (it was folded into "other" in 0003): "I paid" on a meal, and any meal a
-- traveler records, is kept as food, shown on the Money tab and in the split, but outside the budget like lodging
-- (the budget covers sights, getting around, shopping and the rest; lib/money.ts BUDGET_CATEGORIES).
-- run once after 0006 in the supabase dashboard: SQL Editor -> New query -> paste -> Run. safe to run again.
--
-- until it is run, saving a food expense fails with a message pointing here (lib/store.ts dbError); everything else
-- keeps working

alter table public.expenses drop constraint if exists expenses_category_check;
alter table public.expenses add constraint expenses_category_check check (category in ('food', 'transport', 'activity', 'lodging', 'shopping', 'other'));
