/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// Only append: a migration's position is its version.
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
  `
]
