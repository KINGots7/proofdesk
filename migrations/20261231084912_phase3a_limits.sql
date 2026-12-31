-- Phase 3A: limits enforced in the database (the app's routes only translate the error into a 429 message).
--   * 10 upload starts per hashed client address per hour (public.upload_starts, written only by the server route)
--   * 500 submissions per campaign
--   * 20 campaigns per reviewer
-- Each limit raises SQLSTATE PT429, which the Data API answers with HTTP 429 and the message below.
-- Raw IP addresses are never stored: the server stores HMAC-SHA256(ip, server-side secret) only.
-- No SECURITY DEFINER: the counts run as the caller (service_role for uploads; the reviewer, whose own campaigns are
-- exactly the rows RLS shows them, for campaigns). Concurrent inserts are serialised with transaction advisory locks.

create table public.upload_starts (
  id         bigint generated always as identity primary key,
  ip_hash    text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index upload_starts_ip_time_idx on public.upload_starts (ip_hash, created_at);
create index upload_starts_time_idx on public.upload_starts (created_at);
alter table public.upload_starts enable row level security;
-- No grant and no policy for anon or authenticated: only the server route (service_role) reads or writes this table.
revoke all on public.upload_starts from anon, authenticated;

create function public.enforce_upload_start_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('upload_starts:' || new.ip_hash, 0));
  if (select count(*) from public.upload_starts
      where ip_hash = new.ip_hash and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many uploads from your network: at most 10 an hour. Please try again later.'
      using errcode = 'PT429', hint = 'limit:ip_hourly';
  end if;
  return new;
end $$;
create trigger upload_starts_limit before insert on public.upload_starts
  for each row execute function public.enforce_upload_start_limit();

create function public.enforce_campaign_submission_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('submissions:' || new.campaign_id::text, 0));
  if (select count(*) from public.submissions where campaign_id = new.campaign_id) >= 500 then
    raise exception 'This campaign is full: it already has 500 submissions.'
      using errcode = 'PT429', hint = 'limit:campaign_submissions';
  end if;
  return new;
end $$;
create trigger submissions_campaign_limit before insert on public.submissions
  for each row execute function public.enforce_campaign_submission_limit();

create function public.enforce_reviewer_campaign_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('campaigns:' || new.owner_id, 0));
  if (select count(*) from public.campaigns where owner_id = new.owner_id) >= 20 then
    raise exception 'You already have 20 campaigns (the limit). Delete one to create another.'
      using errcode = 'PT429', hint = 'limit:reviewer_campaigns';
  end if;
  return new;
end $$;
create trigger campaigns_reviewer_limit before insert on public.campaigns
  for each row execute function public.enforce_reviewer_campaign_limit();

-- The trigger functions are not callable as RPCs by clients.
revoke execute on function public.enforce_upload_start_limit() from public, anon, authenticated;
revoke execute on function public.enforce_campaign_submission_limit() from public, anon, authenticated;
revoke execute on function public.enforce_reviewer_campaign_limit() from public, anon, authenticated;

-- Cleanup of abandoned "uploading" rows (older than 1 hour) runs on every upload start, from the server route.
create index submissions_uploading_idx on public.submissions (submitted_at) where status = 'uploading';
