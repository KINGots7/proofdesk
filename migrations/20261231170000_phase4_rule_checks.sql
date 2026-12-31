-- Phase 4 (preview): "Must include" list on campaigns, saved AI readings ("Check rules") and AI-check limits.
-- The AI only reads a proof (post author handle, visible handles, hashtags, what it can't read); plain code compares.
-- Nothing here changes a proof's status.

-- 1. Optional "Must include" list: up to 20 items, each "@handle" or "#hashtag". The reviewer may write it.
alter table public.campaigns
  add column must_include text[] not null default '{}'
  check (cardinality(must_include) <= 20
         and array_to_string(must_include, ' ') ~ '^([@#][[:alnum:]_]{1,60}( |$))*$');
grant insert (must_include), update (must_include) on public.campaigns to authenticated;

-- 2. One row per AI call, written by the app's server route (service_role) BEFORE it calls the model, so every call
--    (also one that fails) counts. Limits: 50 per reviewer per UTC day, 200 per UTC day and 2,000 in total for the app.
--    No foreign keys on purpose: deleting a campaign, a proof or an account does not give calls back.
--    No grant to anon or authenticated: only the server route reads or writes it.
create table public.ai_check_usage (
  id            bigint generated always as identity primary key,
  owner_id      text not null,
  submission_id uuid not null,
  created_at    timestamptz not null default now()
);
create index ai_check_usage_owner_time_idx on public.ai_check_usage (owner_id, created_at);
create index ai_check_usage_time_idx on public.ai_check_usage (created_at);
alter table public.ai_check_usage enable row level security;
revoke all on public.ai_check_usage from anon, authenticated;

create function public.enforce_ai_check_limits() returns trigger
language plpgsql set search_path = '' as $$
declare
  day_start timestamptz := date_trunc('day', now() at time zone 'utc') at time zone 'utc';
begin
  -- one app-wide lock: the app-wide limits need every insert serialised
  perform pg_advisory_xact_lock(hashtextextended('ai_check_usage', 0));
  if (select count(*) from public.ai_check_usage) >= 2000 then
    raise exception 'The app has used all 2,000 AI rule checks it is allowed.'
      using errcode = 'PT429', hint = 'limit:ai_total';
  end if;
  if (select count(*) from public.ai_check_usage where created_at >= day_start) >= 200 then
    raise exception 'The app has used its 200 AI rule checks for today (UTC). Please try again tomorrow.'
      using errcode = 'PT429', hint = 'limit:ai_app_daily';
  end if;
  if (select count(*) from public.ai_check_usage where owner_id = new.owner_id and created_at >= day_start) >= 50 then
    raise exception 'You have used your 50 AI rule checks for today (UTC). Please try again tomorrow.'
      using errcode = 'PT429', hint = 'limit:ai_reviewer_daily';
  end if;
  return new;
end $$;
create trigger ai_check_usage_limits before insert on public.ai_check_usage
  for each row execute function public.enforce_ai_check_limits();
revoke execute on function public.enforce_ai_check_limits() from public, anon, authenticated;

-- 3. The saved AI reading of a proof (one per proof), so repeat views cost nothing. Written only by the server route
--    (service_role) after it confirmed with the reviewer's own token that they own the proof; reviewers read only
--    rows of their own campaigns. Deleted with the proof or the campaign.
create table public.rule_checks (
  submission_id uuid primary key references public.submissions(id) on delete cascade,
  campaign_id   uuid not null references public.campaigns(id) on delete cascade,
  reading       jsonb not null,
  model_id      text not null,
  input_tokens  integer not null default 0,
  output_tokens integer not null default 0,
  created_at    timestamptz not null default now()
);
create index rule_checks_campaign_idx on public.rule_checks (campaign_id);
alter table public.rule_checks enable row level security;

create policy "rule_checks_select_own_campaign" on public.rule_checks for select
  to authenticated using (exists (
    select 1 from public.campaigns c where c.id = campaign_id and c.owner_id = (select auth.uid())));

grant select on public.rule_checks to authenticated;
