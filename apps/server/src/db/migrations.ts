/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// Until the first server release, a change goes into a step appended after the first, and before the release every
// step is folded into the first. From then on only append: a migration's position is its version.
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
    -- The phone ID its blocks carry, set when it registers the account or takes over.
    identity bytea unique check (length(identity) = 16),
    -- The owner wants a mail once it sends nothing for 24 hours.
    mail_when_silent boolean not null default false,
    -- The last contact before the silence it mailed about, so it mails again only after a newer one.
    mailed_silence timestamptz,
    -- What the phone last said about itself, sealed under the block key (FORMATS.md, Device Status).
    status bytea check (length(status) = 540),
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  create index on devices (household_id, user_id);
  alter table devices enable row level security;
  alter table devices force row level security;
  create policy household on devices
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  create policy device on devices for select
    using (token_hash = decode(current_setting('app.device_hash', true), 'hex'));
  -- The silence mail reads every household's silent phones that asked for it and their owners; nothing else sets this.
  create policy silent on devices for select
    using (current_setting('app.silence_sweep', true) = 'on' and mail_when_silent
      and coalesce(last_used_at, created_at) < now() - interval '24 hours');
  create policy silent_update on devices for update
    using (current_setting('app.silence_sweep', true) = 'on' and mail_when_silent
      and coalesce(last_used_at, created_at) < now() - interval '24 hours');
  create policy silent on users for select
    using (current_setting('app.silence_sweep', true) = 'on'
      and exists (select 1 from devices d where d.user_id = users.id));

  create table account_keys (
    user_id uuid primary key,
    household_id uuid not null,
    account_id bytea not null unique check (length(account_id) = 16),
    -- Tells a right seed from a wrong one (FORMATS.md) without opening anything.
    key_check bytea not null check (length(key_check) = 32),
    -- The recording phone's ID. Every change of this account's keys, blocks or deletions locks this row.
    device_identity bytea not null check (length(device_identity) = 16),
    -- The seed under a key from the password (FORMATS.md). A password or email change locks this row before users and
    -- clears it in the same transaction.
    wrapped_key bytea check (length(wrapped_key) = 60),
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table account_keys enable row level security;
  alter table account_keys force row level security;
  create policy household on account_keys
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);

  create table blocks (
    user_id uuid not null,
    household_id uuid not null,
    day int not null,
    device_identity bytea not null,
    series bytea not null,
    first int not null,
    last int not null check (first between 1 and last),
    -- A summary holds the day's points thinned (FORMATS.md), so a year reads a few hundred points a day.
    summary boolean not null default false,
    hash bytea not null,
    block bytea not null,
    primary key (user_id, day, device_identity, series, first),
    unique (user_id, hash),
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table blocks enable row level security;
  alter table blocks force row level security;
  create policy household on blocks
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

  -- The account's named places, sealed by the browser or a phone (FORMATS.md). Replaced whole; the version counts the
  -- writes, so a write based on an older list gets 409.
  create table places (
    user_id uuid primary key,
    household_id uuid not null,
    version int not null check (version >= 1),
    places bytea not null,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table places enable row level security;
  alter table places force row level security;
  create policy household on places
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);

  -- A browser session asks a phone of its user to unlock it and, once a phone answered, holds the seed sealed under
  -- the one-time key of the QR code, which the server never sees. One per session.
  create table unlock_requests (
    id uuid primary key,
    household_id uuid not null,
    user_id uuid not null,
    session_id uuid not null unique references sessions (id) on delete cascade,
    sealed bytea check (length(sealed) = 60),
    expires_at timestamptz not null,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table unlock_requests enable row level security;
  alter table unlock_requests force row level security;
  create policy household on unlock_requests
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);

  -- A browser importing another app's export seals blocks under this ID as their device. Only the session that asked
  -- for it with the password uploads them, with the token it got then, so signing out ends it.
  create table imports (
    identity bytea primary key check (length(identity) = 16),
    token_hash bytea not null unique,
    household_id uuid not null,
    user_id uuid not null,
    session_id uuid not null references sessions (id) on delete cascade,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  create index on imports (session_id);
  alter table imports enable row level security;
  alter table imports force row level security;
  create policy household on imports
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);

  -- A live link shows whoever holds it the points its phone sends until it ends. The link carries the ID and a key the
  -- server never sees, so the viewer's page finds the link by its ID without an account.
  create table live_links (
    id bytea primary key check (length(id) = 16),
    household_id uuid not null,
    user_id uuid not null,
    device_id uuid not null references devices on delete cascade,
    created_at timestamptz not null default now(),
    ends_at timestamptz not null,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  create index on live_links (user_id);
  create index on live_links (ends_at);
  alter table live_links enable row level security;
  alter table live_links force row level security;
  create policy household on live_links
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  create policy live on live_links for select
    using (id = decode(current_setting('app.live_link', true), 'hex'));
  -- The cleanup deletes ended links of every household; nothing else sets this.
  create policy ended on live_links for select
    using (current_setting('app.live_sweep', true) = 'on' and ends_at <= now());
  create policy ended_delete on live_links for delete
    using (current_setting('app.live_sweep', true) = 'on' and ends_at <= now());
  create table live_blocks (
    link_id bytea not null references live_links on delete cascade,
    household_id uuid not null,
    -- Counts from 1 per link, so a viewer asks only for what came after the last block it has.
    number int not null check (number >= 1),
    hash bytea not null,
    block bytea not null,
    primary key (link_id, number),
    unique (link_id, hash)
  );
  alter table live_blocks enable row level security;
  alter table live_blocks force row level security;
  create policy household on live_blocks
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  create policy live on live_blocks for select
    using (link_id = decode(current_setting('app.live_link', true), 'hex'));

  -- A backup reads every household's rows; nothing else sets this.
  do $$
  declare t regclass;
  begin
    for t in select oid::regclass from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r' and relrowsecurity loop
      execute format('create policy backup on %s for select using (current_setting(''app.backup'', true) = ''on'')', t);
    end loop;
  end $$;
  `,
  `
  alter table setup
    add column if not exists backup_hour smallint not null default 3 check (backup_hour between 0 and 23),
    add column if not exists backups_kept smallint not null default 14 check (backups_kept between 1 and 365);
  `,
  `
  alter table setup
    add column if not exists backup_every text not null default 'day' check (backup_every in ('day', 'week', 'off')),
    add column if not exists backup_weekday smallint not null default 0 check (backup_weekday between 0 and 6);
  `,
  `
  alter table setup add column if not exists server_version text;
  `,
  `
  alter table setup add column if not exists restore_id uuid not null default gen_random_uuid();
  `,
  `
  -- The account's trip edits, sealed by the browser or a phone (FORMATS.md) and replaced whole, as the places are.
  create table if not exists trip_edits (
    user_id uuid primary key,
    household_id uuid not null,
    version int not null check (version >= 1),
    edits bytea not null,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table trip_edits enable row level security;
  alter table trip_edits force row level security;
  drop policy if exists household on trip_edits;
  create policy household on trip_edits
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  drop policy if exists backup on trip_edits;
  create policy backup on trip_edits for select using (current_setting('app.backup', true) = 'on');
  `,
  `
  -- The basemap an admin set for everyone on the server, none for maps.mxd.codes.
  alter table setup
    add column if not exists map_style text,
    add column if not exists map_style_dark text,
    add column if not exists map_attribution text;
  `,
  `
  -- The raster maps admins added beside the basemap, for everyone on the server.
  create table if not exists map_layers (
    id uuid primary key,
    name text not null,
    tiles text not null,
    attribution text not null,
    min_zoom smallint not null,
    max_zoom smallint not null,
    created_at timestamptz not null default now()
  );
  `,
  `
  -- A layer is raster tiles or a MapLibre style, whose zooms say nothing.
  alter table map_layers
    add column if not exists type text not null default 'raster' check (type in ('raster', 'style'));
  alter table map_layers alter column type drop default;
  do $$
  begin
    if exists (select from information_schema.columns where table_name = 'map_layers' and column_name = 'tiles') then
      alter table map_layers rename column tiles to url;
    end if;
  end $$;
  `,
  `
  -- When the session's login was, which caps how long use extends it, and its last use, to the day.
  alter table sessions
    add column if not exists created_at timestamptz not null default now(),
    add column if not exists last_used_at timestamptz not null default now();
  alter table sessions no force row level security;
  update sessions set last_used_at = expires_at - interval '30 days';
  alter table sessions force row level security;
  `,
  `
  -- What an entry hides is sealed (FORMATS.md, Trash). The server can't seal the dates of old entries, so they go.
  do $$
  begin
    if exists (select from information_schema.columns where table_name = 'trash' and column_name = 'from_date') then
      truncate trash;
      alter table trash
        drop column from_date,
        drop column to_date,
        drop column points,
        add column sealed bytea not null;
      create index on trash (user_id, trashed_at);
    end if;
  end $$;
  `,
  `
  alter table households
    drop column if exists name,
    drop column if exists created_at;
  alter table replaced_hashes drop column if exists day;
  `,
  `
  -- The Immich an admin connected for everyone: the address this server calls, and the one browsers open it at.
  alter table setup
    add column if not exists immich_address text,
    add column if not exists immich_open_address text;
  -- The account's Immich API key and photo choices, sealed by the browser (FORMATS.md) and replaced whole.
  create table if not exists photos (
    user_id uuid primary key,
    household_id uuid not null,
    version int not null check (version >= 1),
    photos bytea not null,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table photos enable row level security;
  alter table photos force row level security;
  drop policy if exists household on photos;
  create policy household on photos
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  drop policy if exists backup on photos;
  create policy backup on photos for select using (current_setting('app.backup', true) = 'on');
  `,
  `
  -- A change of Immich's address deletes every user's photos list, so no stored API key is sent to another Immich.
  drop policy if exists immich_change on photos;
  create policy immich_change on photos for delete using (current_setting('app.immich_change', true) = 'on');
  -- A random ID for the address in use, which changes with the address.
  alter table setup add column if not exists immich_connection uuid not null default gen_random_uuid();
  -- Backups leave the photos lists out, so they need no policy to read them.
  drop policy if exists backup on photos;
  `,
  `
  -- The cleanup deletes what expired in every household; nothing else sets this.
  drop policy if exists expired_delete on unlock_requests;
  create policy expired_delete on unlock_requests for delete
    using (current_setting('app.expired_sweep', true) = 'on' and expires_at <= now());
  drop policy if exists kept_over on sessions;
  create policy kept_over on sessions for update
    using (current_setting('app.expired_sweep', true) = 'on' and kept_until <= now())
    with check (current_setting('app.expired_sweep', true) = 'on' and kept_key is null);
  `,
  `
  -- Which photos the account hides and at which places it shows none, sealed by the browser (FORMATS.md) and replaced
  -- whole. A table of its own, so it is in the backups and outlives the Immich API key in photos.
  create table if not exists photo_choices (
    user_id uuid primary key,
    household_id uuid not null,
    version int not null check (version >= 1),
    choices bytea not null,
    foreign key (household_id, user_id) references users (household_id, id) on delete cascade
  );
  alter table photo_choices enable row level security;
  alter table photo_choices force row level security;
  drop policy if exists household on photo_choices;
  create policy household on photo_choices
    using (household_id = nullif(current_setting('app.household_id', true), '')::uuid);
  drop policy if exists backup on photo_choices;
  create policy backup on photo_choices for select using (current_setting('app.backup', true) = 'on');
  `,
  `
  -- Whether the server asks colota.app once a day for the newest version.
  alter table setup add column if not exists check_updates boolean not null default true;
  `,
  `
  -- Whether browsers may load elevation data from maps.mxd.codes beside an admin's own basemap.
  alter table setup add column if not exists map_elevation boolean not null default false;
  `
]
