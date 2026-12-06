/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// One step, changed in place, until the first server release. From then on only append: a migration's position is
// its version.
// Row-level security hides all rows here, so switch `force` off and back on to change data.
export const migrations = [
  `
  create table households (
    id uuid primary key,
    name text not null,
    created_at timestamptz not null default now()
  );
  alter table households enable row level security;
  alter table households force row level security;
  create policy household on households
    using (id = nullif(current_setting('app.household_id', true), '')::uuid);

  create table setup (done boolean primary key default true check (done));

  create table users (
    id uuid primary key,
    household_id uuid not null references households,
    name text not null,
    email text not null unique check (email = lower(email)),
    password_hash text not null,
    role text not null check (role in ('admin', 'user')),
    created_at timestamptz not null default now(),
    unique (household_id, id)
  );
  alter table users enable row level security;
  alter table users force row level security;
  create policy household on users
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  create policy login on users for select
    using (email = current_setting('app.login_email', true));

  create table sessions (
    token_hash bytea primary key,
    household_id uuid not null,
    user_id uuid not null,
    expires_at timestamptz not null,
    kept_key bytea check (length(kept_key) = 60),
    kept_until timestamptz,
    -- Names the session in the user's list of browsers, where the token hash must not appear.
    id uuid not null unique default gen_random_uuid(),
    -- Like "Firefox on Linux", never the whole User-Agent.
    label text,
    check ((kept_key is null) = (kept_until is null)),
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  create index on sessions (household_id, user_id);
  alter table sessions enable row level security;
  alter table sessions force row level security;
  create policy household on sessions
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  create policy session on sessions for select
    using (token_hash = decode(current_setting('app.session_hash', true), 'hex'));

  create unlogged table attempts (
    key bytea primary key,
    count int not null,
    ends_at timestamptz not null
  );
  create index on attempts (ends_at);

  create table browsers (
    token_hash bytea primary key,
    household_id uuid not null,
    user_id uuid not null,
    expires_at timestamptz not null,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  create index on browsers (household_id, user_id);
  alter table browsers enable row level security;
  alter table browsers force row level security;
  create policy household on browsers
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  create policy browser on browsers for select
    using (token_hash = decode(current_setting('app.browser_hash', true), 'hex'));

  create table invites (
    id uuid primary key,
    token_hash bytea not null unique,
    household_id uuid not null references households,
    expires_at timestamptz not null
  );
  alter table invites enable row level security;
  alter table invites force row level security;
  create policy household on invites
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  create policy invite on invites for select
    using (token_hash = decode(current_setting('app.invite_hash', true), 'hex'));

  create table pairings (
    code_hash bytea primary key,
    household_id uuid not null,
    user_id uuid not null unique,
    expires_at timestamptz not null,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table pairings enable row level security;
  alter table pairings force row level security;
  create policy household on pairings
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  create policy pairing on pairings for select
    using (code_hash = decode(current_setting('app.pairing_hash', true), 'hex'));

  create table password_resets (
    token_hash bytea primary key,
    household_id uuid not null,
    user_id uuid not null unique,
    expires_at timestamptz not null,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table password_resets enable row level security;
  alter table password_resets force row level security;
  create policy household on password_resets
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  create policy reset on password_resets for select
    using (token_hash = decode(current_setting('app.reset_hash', true), 'hex'));

  create table devices (
    id uuid primary key,
    token_hash bytea not null unique,
    household_id uuid not null,
    user_id uuid not null,
    name text not null,
    created_at timestamptz not null default now(),
    last_used_at timestamptz,
    identity bytea unique check (length(identity) = 16),
    -- Until then a new phone that showed a root-signed request may read the history, to prepare a switch.
    read_until timestamptz,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  create index on devices (household_id, user_id);
  alter table devices enable row level security;
  alter table devices force row level security;
  create policy household on devices
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  create policy device on devices for select
    using (token_hash = decode(current_setting('app.device_hash', true), 'hex'));

  create table account_keys (
    user_id uuid primary key,
    household_id uuid not null,
    account_id bytea not null unique check (length(account_id) = 16),
    -- The current card, and so the recording phone. Every change of this account's keys, blocks or deletions locks this row.
    generation int not null check (generation >= 1),
    -- The recovery seed under a key from the password (FORMATS.md). A password or email change locks this row before
    -- users and clears it in the same transaction.
    wrapped_key bytea check (length(wrapped_key) = 60),
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table account_keys enable row level security;
  alter table account_keys force row level security;
  create policy household on account_keys
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);

  -- Only ever added to: blocks stay readable after a device is removed or paired again.
  create table cards (
    user_id uuid not null,
    household_id uuid not null,
    generation int not null check (generation >= 1),
    device_identity bytea not null,
    card bytea not null,
    created_at timestamptz not null default now(),
    primary key (user_id, generation),
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table cards enable row level security;
  alter table cards force row level security;
  create policy household on cards
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);

  -- A day key sealed for one reader. Never overwritten.
  create table key_copies (
    user_id uuid not null,
    household_id uuid not null,
    key_id bytea not null,
    reader bytea not null,
    day int not null,
    generation int not null,
    copy bytea not null,
    primary key (user_id, key_id, reader),
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table key_copies enable row level security;
  alter table key_copies force row level security;
  create policy household on key_copies
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);

  create table blocks (
    user_id uuid not null,
    household_id uuid not null,
    day int not null,
    device_identity bytea not null,
    generation int not null,
    series bytea not null,
    first int not null,
    last int not null check (first between 1 and last),
    -- A summary holds the day's points thinned (FORMATS.md), so a year reads a few hundred points a day.
    summary boolean not null default false,
    key_id bytea not null,
    hash bytea not null,
    block bytea not null,
    primary key (user_id, day, device_identity, generation, series, first),
    unique (user_id, hash),
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table blocks enable row level security;
  alter table blocks force row level security;
  create policy household on blocks
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);

  -- The blocks of one day that the recording phone vouched for at its switch, by generation, signed by it.
  create table adoptions (
    user_id uuid not null,
    household_id uuid not null,
    day int not null,
    adoption bytea not null,
    primary key (user_id, day),
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table adoptions enable row level security;
  alter table adoptions force row level security;
  create policy household on adoptions
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);

  -- Blocks of a deleted day that were sealed before the delete are answered "deleted".
  create table deletions (
    user_id uuid not null,
    household_id uuid not null,
    day int not null,
    deleted_at timestamptz not null,
    primary key (user_id, day),
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table deletions enable row level security;
  alter table deletions force row level security;
  create policy household on deletions
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);

  -- Answers late retries of replaced blocks for 30 days.
  create table replaced_hashes (
    user_id uuid not null,
    household_id uuid not null,
    hash bytea not null,
    day int not null,
    replaced_at timestamptz not null default now(),
    primary key (user_id, hash),
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  create index on replaced_hashes (user_id, replaced_at);
  alter table replaced_hashes enable row level security;
  alter table replaced_hashes force row level security;
  create policy household on replaced_hashes
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);

  -- Local dates whose points every reader hides until the recording phone removes them for good.
  create table trash (
    id uuid primary key,
    user_id uuid not null,
    household_id uuid not null,
    from_date date not null,
    to_date date not null check (from_date <= to_date),
    points int not null check (points >= 0),
    trashed_at timestamptz not null default now(),
    purge_at timestamptz not null,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  create index on trash (user_id, from_date);
  alter table trash enable row level security;
  alter table trash force row level security;
  create policy household on trash
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);

  -- A browser session asks a phone of its user to unlock it: its one-time X-Wing public key and, once a phone
  -- answered, the recovery seed sealed for that key, which the server can't open. One per session.
  create table unlock_requests (
    id uuid primary key,
    household_id uuid not null,
    user_id uuid not null,
    session_id uuid not null unique references sessions (id) on delete cascade,
    public_key bytea not null check (length(public_key) = 1216),
    sealed bytea check (length(sealed) = 1176),
    expires_at timestamptz not null,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table unlock_requests enable row level security;
  alter table unlock_requests force row level security;
  create policy household on unlock_requests
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  `
]
