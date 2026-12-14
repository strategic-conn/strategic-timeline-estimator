-- 0056_estimate_reviews.sql — developers / creatives review an estimate's hours
-- before it goes to Zoho (decided 2026-12-15).
--
-- The estimate's creator (admin / manager) picks reviewers: a developer for IT
-- work, a creative for Creative work, both when the estimate has both. Each
-- reviewer gets a COPY of the lines (hours only — never rates or prices),
-- edits it, and sends it back. The creator sees the changes and accepts them
-- onto the estimate. Send to Zoho / Approve wait until every discipline on the
-- estimate has an accepted review (lib/estimator/review.ts).
--
-- Reviewers are usually members, who cannot read `proposals` (admin + manager
-- RLS, and the lines carry rate snapshots). So a reviewer never touches
-- `proposals` or this table directly: /api/estimate-reviews reads and writes
-- for them with the service key, after checking the row is theirs. The
-- policies below are for the creator's side.

create table if not exists estimate_reviews (
  id              uuid primary key default gen_random_uuid(),
  proposal_id     uuid not null references proposals(id) on delete cascade,
  reviewer_id     uuid not null references profiles(id) on delete cascade,
  discipline      text not null check (discipline in ('dev', 'creative')),
  status          text not null default 'pending'
                  check (status in ('pending', 'submitted', 'accepted')),
  request_note    text not null default '' check (char_length(request_note) <= 1000),
  reply_note      text not null default '' check (char_length(reply_note) <= 2000),
  -- The lines as sent (hours only) and the reviewer's edited copy.
  base_lines      jsonb not null default '[]'::jsonb check (jsonb_typeof(base_lines) = 'array'),
  proposed_lines  jsonb not null default '[]'::jsonb check (jsonb_typeof(proposed_lines) = 'array'),
  requested_by    uuid references profiles(id) on delete set null default auth.uid(),
  requested_at    timestamptz not null default now(),
  submitted_at    timestamptz,
  accepted_at     timestamptz,
  unique (proposal_id, reviewer_id, discipline)
);

create index if not exists estimate_reviews_proposal_idx on estimate_reviews (proposal_id);
create index if not exists estimate_reviews_reviewer_idx on estimate_reviews (reviewer_id);
create index if not exists estimate_reviews_requested_by_idx on estimate_reviews (requested_by);

alter table estimate_reviews enable row level security;

drop policy if exists "estimate reviews read" on estimate_reviews;
create policy "estimate reviews read" on estimate_reviews
  for select using (
    current_user_role() in ('admin', 'manager') or reviewer_id = auth.uid()
  );

drop policy if exists "estimate reviews write" on estimate_reviews;
create policy "estimate reviews write" on estimate_reviews
  for all using (current_user_role() in ('admin', 'manager'))
  with check (current_user_role() in ('admin', 'manager'));

-- Two-factor gate (0052): every RLS table carries it.
drop policy if exists mfa_aal2 on estimate_reviews;
create policy mfa_aal2 on estimate_reviews as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));

-- Who asked, and when, can't be forged. Stamped on a new request and on
-- "ask again" (an upsert that sends a returned review back to pending).
create or replace function stamp_estimate_review()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or (new.status = 'pending' and old.status <> 'pending') then
    if auth.uid() is not null then
      new.requested_by := auth.uid();
    end if;
    new.requested_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists estimate_reviews_stamp on estimate_reviews;
create trigger estimate_reviews_stamp
  before insert or update on estimate_reviews
  for each row execute function stamp_estimate_review();
