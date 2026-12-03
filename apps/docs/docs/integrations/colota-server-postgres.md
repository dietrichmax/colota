---
title: "Using Your Own PostgreSQL"
description: "Database, role and connection URL for Colota Server on an existing PostgreSQL"
draft: true
---

Colota Server can use a PostgreSQL you already run instead of the bundled one. It needs PostgreSQL 16 or newer.

## Create the Database

1. Connect to your PostgreSQL as an administrator:

   ```bash
   psql -U postgres
   ```

2. Create a role and a database it owns:

   ```sql
   CREATE ROLE colota LOGIN PASSWORD 'choose-a-password';
   CREATE DATABASE colota OWNER colota;
   ```

3. Allow the server's address for the `colota` database in `pg_hba.conf`. Inside a container, `localhost` is the container, not the host.

4. Set the server's connection URL:

   ```bash
   DATABASE_URL=postgres://colota:choose-a-password@db.example.org:5432/colota?sslmode=verify-full
   ```

5. Start the server. It creates its tables on the first start.

Percent-encode special characters in the password, such as `@` as `%40`. Keep `sslmode=verify-full` when the database is on another machine, so the password and the data travel encrypted.

## Role Requirements

The role must own the database. The server refuses to start as a superuser or with `BYPASSRLS`, because both skip the row-level security that keeps households apart.

A cluster upgraded from PostgreSQL 14 or older may leave the `public` schema with `postgres`. If the server can't create its tables, run `ALTER SCHEMA public OWNER TO colota;` in the `colota` database.

See [Colota Server Reference](colota-server-reference.md) for every environment variable.
