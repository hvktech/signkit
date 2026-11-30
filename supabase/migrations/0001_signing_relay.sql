create table public.sk_sessions (
  id text primary key,
  sender_hash text not null,
  signer_hash text not null,
  status text not null default 'open' check (status in ('open','submitted','revoked')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  opened_at timestamptz,
  submitted_at timestamptz
);
alter table public.sk_sessions enable row level security;
-- No policies: only the relay edge function (service role) can access it.
revoke all on public.sk_sessions from anon, authenticated;
insert into storage.buckets (id, name, public, file_size_limit) values ('sk', 'sk', false, 31457280)
  on conflict (id) do nothing;
