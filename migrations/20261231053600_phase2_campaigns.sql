-- Phase 2: reviewers' campaigns, contributor submissions and fingerprints.
-- Every table: grant, row level security and one policy per operation. Reviewers (authenticated) see only rows of
-- campaigns they own. Signed-out visitors (anon) get no grant on any table: contributors submit through the app's
-- server routes (service_role), which return only what a contributor may see.

create table public.campaigns (
  id         uuid primary key default gen_random_uuid(),
  owner_id   text not null default auth.uid() references auth."user"(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 200),
  rules      text not null default '' check (char_length(rules) <= 5000),
  ends_at    date not null,
  created_at timestamptz not null default now()
);
create index campaigns_owner_idx on public.campaigns (owner_id);
alter table public.campaigns enable row level security;

create policy "campaigns_select_own" on public.campaigns for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "campaigns_insert_own" on public.campaigns for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "campaigns_update_own" on public.campaigns for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "campaigns_delete_own" on public.campaigns for delete
  to authenticated using ((select auth.uid()) = owner_id);

-- owner_id is set by its default (the signed-in reviewer); only these columns can be written by a reviewer
grant select, delete on public.campaigns to authenticated;
grant insert (name, rules, ends_at), update (name, rules, ends_at) on public.campaigns to authenticated;

-- One row per contributor proof. Inserted only by the app's server route (service_role) after it validated the
-- campaign, the file type and the size; the image itself is in the private S3 bucket under c/<campaign_id>/<id>.
create table public.submissions (
  id           uuid primary key default gen_random_uuid(),
  campaign_id  uuid not null references public.campaigns(id) on delete cascade,
  name         text not null default '' check (char_length(name) <= 200),
  handle       text not null default '' check (char_length(handle) <= 100),
  proof_url    text not null default '' check (char_length(proof_url) <= 500),
  submitted_at timestamptz not null default now(),
  status       text not null default 'uploading'
               check (status in ('uploading', 'pending', 'flagged', 'approved', 'rejected', 'redo-requested')),
  image_type   text not null check (image_type in ('image/jpeg', 'image/png', 'image/webp')),
  image_size   integer not null check (image_size > 0 and image_size <= 10485760),
  -- duplicate check done (in a reviewer's browser, from the stored image) and its matches against earlier proofs
  checked      boolean not null default false,
  matches      jsonb not null default '[]'::jsonb,
  reason       text check (char_length(reason) <= 1000),
  decided_at   timestamptz,
  redo_count   integer not null default 0,
  source       text not null default 'form'
);
create index submissions_campaign_idx on public.submissions (campaign_id, submitted_at);
alter table public.submissions enable row level security;

create policy "submissions_select_own_campaign" on public.submissions for select
  to authenticated using (exists (
    select 1 from public.campaigns c where c.id = campaign_id and c.owner_id = (select auth.uid())));
create policy "submissions_update_own_campaign" on public.submissions for update
  to authenticated using (exists (
    select 1 from public.campaigns c where c.id = campaign_id and c.owner_id = (select auth.uid())))
  with check (exists (
    select 1 from public.campaigns c where c.id = campaign_id and c.owner_id = (select auth.uid())));
create policy "submissions_delete_own_campaign" on public.submissions for delete
  to authenticated using (exists (
    select 1 from public.campaigns c where c.id = campaign_id and c.owner_id = (select auth.uid())));

-- no insert grant: contributors' rows come from the server route; reviewers may only change the review columns
grant select, delete on public.submissions to authenticated;
grant update (status, reason, decided_at, checked, matches) on public.submissions to authenticated;

-- The engine fingerprint of a proof, computed in the reviewer's browser from the stored image.
create table public.fingerprints (
  submission_id uuid primary key references public.submissions(id) on delete cascade,
  campaign_id   uuid not null references public.campaigns(id) on delete cascade,
  fp            jsonb not null,
  created_at    timestamptz not null default now()
);
create index fingerprints_campaign_idx on public.fingerprints (campaign_id);
alter table public.fingerprints enable row level security;

create policy "fingerprints_select_own_campaign" on public.fingerprints for select
  to authenticated using (exists (
    select 1 from public.campaigns c where c.id = campaign_id and c.owner_id = (select auth.uid())));
-- insert / update: the submission must belong to that campaign, and the campaign to the reviewer
create policy "fingerprints_insert_own_campaign" on public.fingerprints for insert
  to authenticated with check (exists (
    select 1 from public.submissions s join public.campaigns c on c.id = s.campaign_id
    where s.id = submission_id and c.id = campaign_id and c.owner_id = (select auth.uid())));
create policy "fingerprints_update_own_campaign" on public.fingerprints for update
  to authenticated using (exists (
    select 1 from public.campaigns c where c.id = campaign_id and c.owner_id = (select auth.uid())))
  with check (exists (
    select 1 from public.submissions s join public.campaigns c on c.id = s.campaign_id
    where s.id = submission_id and c.id = campaign_id and c.owner_id = (select auth.uid())));
create policy "fingerprints_delete_own_campaign" on public.fingerprints for delete
  to authenticated using (exists (
    select 1 from public.campaigns c where c.id = campaign_id and c.owner_id = (select auth.uid())));

grant select, insert, update, delete on public.fingerprints to authenticated;
