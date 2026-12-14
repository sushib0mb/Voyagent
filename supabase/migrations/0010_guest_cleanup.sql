-- deletes guest (anonymous) accounts nobody uses any more, on the 1st and 16th of every month at 04:00 UTC (about
-- every 15 days). run once after 0009 in the supabase dashboard: SQL Editor -> New query -> paste -> Run. safe to
-- run again.
--
-- every browser that needs a sign-in gets a guest account (lib/supabase/browser.ts, ensureSession), and supabase
-- never removes them by itself: they pile up and count as monthly active users. a guest is deleted when it is over
-- 30 days old and none of its trips was changed in the last 30 days. deleting the user deletes its trips, expenses,
-- tokens and the rest with it (the tables' "on delete cascade"); accounts with an email are never touched

-- pg_cron runs the job inside the database; on supabase it lives in pg_catalog (Database -> Extensions -> pg_cron)
create extension if not exists pg_cron with schema pg_catalog;

-- trip_payments.from_person/to_person are "on delete restrict", so a guest's trips go first, in their own step,
-- before the cascade from auth.users could trip over that order. returns how many guests were deleted
create or replace function public.delete_stale_guests(idle interval default interval '30 days')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    stale uuid[];
begin
    select coalesce(array_agg(u.id), '{}') into stale
    from auth.users u
    where u.is_anonymous
      and u.created_at < now() - idle
      and not exists (
          select 1 from public.trips t
          where t.user_id = u.id and t.updated_at > now() - idle
      );

    if cardinality(stale) = 0 then
        return 0;
    end if;

    delete from public.trip_payments p using public.trips t where p.trip_id = t.id and t.user_id = any (stale);
    delete from public.trips where user_id = any (stale);
    delete from auth.users where id = any (stale);
    return cardinality(stale);
end;
$$;

-- only the scheduled job (run as postgres) may call it: never the site's visitors through the api
revoke all on function public.delete_stale_guests(interval) from public, anon, authenticated;

-- one job under a fixed name: scheduling again replaces it, so running this file twice leaves one
select cron.schedule('delete-stale-guests', '0 4 1,16 * *', 'select public.delete_stale_guests()');
