create table if not exists public.flight_photos (
  id uuid primary key default gen_random_uuid(),
  storage_path text not null unique,
  airline_iata text not null check (airline_iata ~ '^[A-Z0-9]{2,3}$'),
  airline_icao text not null check (airline_icao ~ '^[A-Z0-9]{3}$'),
  aircraft text not null check (char_length(btrim(aircraft)) between 1 and 100),
  caption text check (caption is null or char_length(caption) <= 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  submitter_discord_id text check (
    submitter_discord_id is null or submitter_discord_id ~ '^[0-9]{17,20}$'
  ),
  submitter_name text check (
    submitter_name is null or char_length(submitter_name) between 1 and 100
  ),
  submitted_at timestamptz not null default now(),
  reviewed_by_discord_id text check (
    reviewed_by_discord_id is null or reviewed_by_discord_id = '1388554248144293919'
  ),
  reviewed_at timestamptz,
  check (
    (status = 'pending' and reviewed_at is null and reviewed_by_discord_id is null)
    or (status <> 'pending' and reviewed_at is not null and reviewed_by_discord_id is not null)
  )
);

create index if not exists flight_photos_approved_submitted_idx
  on public.flight_photos (submitted_at desc)
  where status = 'approved';

create index if not exists flight_photos_pending_submitted_idx
  on public.flight_photos (submitted_at asc)
  where status = 'pending';

alter table public.flight_photos enable row level security;

revoke all on public.flight_photos from public, anon, authenticated;
grant all on public.flight_photos to service_role;

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'aircraft-photos',
  'aircraft-photos',
  false,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
