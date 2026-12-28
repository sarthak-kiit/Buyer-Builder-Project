-- Home finder schema. Rules that must never break are database constraints, not only code.
create table users (
  id uuid primary key,
  email text not null unique,
  role text not null check (role in ('buyer', 'builder', 'admin')),
  created_at timestamptz not null default now()
);

create table builders (
  user_id uuid primary key references users (id),
  company_name text not null,
  rera_promoter_no text not null unique,
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  review_note text,
  trust int not null default 70 check (trust between 0 and 100),
  created_at timestamptz not null default now()
);

create table projects (
  id uuid primary key default gen_random_uuid(),
  builder_id uuid not null references builders (user_id),
  name text not null,
  locality text not null,
  address text not null,
  lat double precision not null,
  lng double precision not null,
  rera_no text not null unique,
  description text not null default '',
  created_at timestamptz not null default now()
);
create index projects_builder on projects (builder_id);
create index projects_locality on projects (locality);

create table flats (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects (id),
  unit_label text not null,
  status text not null default 'draft' check (status in ('draft', 'live', 'hidden', 'reserved', 'handed_over')),
  live_version int,
  offer_price bigint check (offer_price > 0),
  offer_ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, unit_label),
  check (status = 'draft' or live_version is not null),
  check ((offer_price is null) = (offer_ends_at is null))
);
create index flats_status on flats (status);

-- A version's content can change only while it is a draft. What the admin approved is what buyers see.
create table flat_versions (
  flat_id uuid not null references flats (id),
  version int not null check (version > 0),
  status text not null default 'draft' check (status in ('draft', 'pending', 'approved', 'rejected', 'superseded')),
  form jsonb not null,
  list_total bigint,
  per_sqft int,
  bhk int,
  carpet_sqft int,
  warnings jsonb not null default '[]',
  review_note text,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  decided_at timestamptz,
  decided_by uuid references users (id),
  primary key (flat_id, version),
  check (status in ('draft', 'superseded') or (list_total is not null and per_sqft is not null and bhk is not null and carpet_sqft is not null))
);
create unique index flat_versions_one_open on flat_versions (flat_id) where status in ('draft', 'pending');
create index flat_versions_queue on flat_versions (submitted_at) where status = 'pending';
alter table flats add foreign key (id, live_version) references flat_versions (flat_id, version);

create function lock_submitted_versions() returns trigger language plpgsql as $$
begin
  if old.status <> 'draft' and (new.form is distinct from old.form or new.list_total is distinct from old.list_total) then
    raise exception 'flat version % of % is locked', old.version, old.flat_id;
  end if;
  return new;
end $$;
create trigger flat_versions_lock before update on flat_versions for each row execute function lock_submitted_versions();

create table flat_photos (
  id uuid primary key default gen_random_uuid(),
  flat_id uuid not null references flats (id),
  kind text not null check (kind in ('photo', 'floor_plan', 'brochure')),
  file_key text not null unique,
  approved_at timestamptz,
  created_at timestamptz not null default now()
);
create index flat_photos_flat on flat_photos (flat_id);

create table buyer_profiles (
  user_id uuid primary key references users (id),
  profile jsonb not null,
  updated_at timestamptz not null default now()
);

create table group_deals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects (id),
  min_buyers int not null default 10 check (min_buyers between 10 and 200),
  discount_pct numeric(4, 1) not null check (discount_pct between 1 and 30),
  status text not null default 'open' check (status in ('open', 'unlocked', 'expired')),
  opened_at timestamptz not null default now(),
  closes_at timestamptz not null,
  unlocked_at timestamptz,
  price_valid_until timestamptz,
  check ((status = 'unlocked') <= (price_valid_until is not null))
);
create unique index group_deals_one_active on group_deals (project_id) where status in ('open', 'unlocked');

-- The list price of each flat on the day the deal opened, so a builder cannot raise prices and then "discount" them.
create table deal_flats (
  deal_id uuid not null references group_deals (id),
  flat_id uuid not null references flats (id),
  frozen_total bigint not null,
  primary key (deal_id, flat_id)
);

create table deal_members (
  deal_id uuid not null references group_deals (id),
  buyer_id uuid not null references users (id),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (deal_id, buyer_id)
);
create index deal_members_buyer on deal_members (buyer_id) where left_at is null;

create table site_visits (
  id uuid primary key default gen_random_uuid(),
  flat_id uuid not null references flats (id),
  builder_id uuid not null references builders (user_id),
  buyer_id uuid not null references users (id),
  slot_at timestamptz not null,
  status text not null default 'requested' check (status in ('requested', 'confirmed', 'done', 'cancelled')),
  created_at timestamptz not null default now()
);
create unique index site_visits_builder_slot on site_visits (builder_id, slot_at) where status in ('requested', 'confirmed');
create unique index site_visits_buyer_slot on site_visits (buyer_id, slot_at) where status in ('requested', 'confirmed');
create unique index site_visits_one_open on site_visits (flat_id, buyer_id) where status in ('requested', 'confirmed');

create table reservations (
  id uuid primary key default gen_random_uuid(),
  flat_id uuid not null,
  version int not null,
  buyer_id uuid not null references users (id),
  price bigint not null check (price > 0),
  price_source text not null check (price_source in ('list', 'offer', 'group_deal')),
  all_in bigint not null,
  status text not null default 'held' check (status in ('held', 'confirmed', 'handed_over', 'cancelled', 'expired')),
  held_until timestamptz not null,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  handed_over_at timestamptz,
  checked_at timestamptz,
  foreign key (flat_id, version) references flat_versions (flat_id, version)
);
-- The rule that stops two buyers getting the same flat, even at the same moment.
create unique index reservations_one_per_flat on reservations (flat_id) where status in ('held', 'confirmed', 'handed_over');
create unique index reservations_one_per_buyer on reservations (buyer_id) where status in ('held', 'confirmed');
create index reservations_expiry on reservations (held_until) where status = 'held';

create table handover_issues (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references reservations (id),
  builder_id uuid not null references builders (user_id),
  item_key text not null,
  label text not null,
  promised text not null,
  received text not null,
  note text not null default '',
  status text not null default 'open' check (status in ('open', 'accepted', 'disputed', 'upheld', 'dismissed')),
  builder_reply text,
  decision_note text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (reservation_id, item_key)
);
create index handover_issues_builder on handover_issues (builder_id, status);

create table reviews (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null unique references reservations (id),
  builder_id uuid not null references builders (user_id),
  stars int not null check (stars between 1 and 5),
  comment text not null default '',
  created_at timestamptz not null default now()
);
create index reviews_builder on reviews (builder_id);

-- Events are written in the same transaction as the change they describe, so none can be lost.
-- 'domain' rows carry ids only (they also go to analytics). 'email' rows carry an address and go only to the mailer.
create table outbox (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('domain', 'email')),
  type text not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  expanded_at timestamptz,
  claimed_until timestamptz,
  attempts int not null default 0,
  sent_at timestamptz
);
create index outbox_unsent on outbox (created_at) where sent_at is null;
create index outbox_unexpanded on outbox (created_at) where kind = 'domain' and expanded_at is null;

create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  action text not null,
  entity text not null,
  entity_id text not null,
  detail jsonb not null default '{}'
);
