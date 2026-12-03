-- Per-user climbed peak progress used by js/supabase-auth.js.
-- Run in Supabase Dashboard > SQL Editor before enabling account-based progress.
create table if not exists public.climbed_peaks (
  user_id uuid not null references auth.users(id) on delete cascade,
  peak_name text not null,
  climbed_on date,
  created_at timestamptz not null default now(),
  constraint climbed_peaks_user_peak_unique unique (user_id, peak_name)
);

alter table public.climbed_peaks enable row level security;
drop policy if exists "Users manage their own climbed peaks" on public.climbed_peaks;
create policy "Users manage their own climbed peaks"
  on public.climbed_peaks for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.climbed_peaks to authenticated;
