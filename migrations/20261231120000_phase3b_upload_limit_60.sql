-- Phase 3B (before production): raise the upload-start limit from 10 to 60 per hashed client address per hour.
-- Same function as 20261231084912_phase3a_limits.sql (advisory lock, PT429, no SECURITY DEFINER); only the number
-- and the message change. The trigger keeps calling this function, so it is replaced in place.

create or replace function public.enforce_upload_start_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('upload_starts:' || new.ip_hash, 0));
  if (select count(*) from public.upload_starts
      where ip_hash = new.ip_hash and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Too many uploads from your network: at most 60 an hour. Please try again later.'
      using errcode = 'PT429', hint = 'limit:ip_hourly';
  end if;
  return new;
end $$;

-- create or replace keeps existing privileges; revoke again so this file stands on its own.
revoke execute on function public.enforce_upload_start_limit() from public, anon, authenticated;
