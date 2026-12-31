# Colota Server

[![Shield: Docker Pulls](https://img.shields.io/docker/pulls/mxdcodes/colota-server?label=Docker%20Pull)](https://hub.docker.com/r/mxdcodes/colota-server) ![Shield: Docker Image Size](https://img.shields.io/docker/image-size/mxdcodes/colota-server?label=Image%20Size) [![Build](https://github.com/dietrichmax/colota/actions/workflows/server-publish.yml/badge.svg)](https://github.com/dietrichmax/colota/actions/workflows/server-publish.yml)

Keeps the history of the [Colota](https://colota.app) app and shows it in the browser. The phone encrypts every point before it uploads it, so the server stores only ciphertext and can't read positions.

Not released yet. Until the first release an update can still mean starting with an empty database. Keep the history on the phone as your main copy.

**Reference:** [API.md](API.md) (the phone's routes) · [FORMATS.md](FORMATS.md) (signed objects and encryption)

## Requirements

- A server with Docker and Docker Compose 2.23.1 or newer
- A domain with an A or AAAA record for that server
- Ports 80 and 443 open

## Installation

1. Create a folder with [`compose.yml`](compose.yml) and a folder for backups that the server's user (65532) may write to:

   ```sh
   mkdir -p colota-server/backups && cd colota-server
   sudo chown 65532:65532 backups
   curl -fsSLO https://raw.githubusercontent.com/dietrichmax/colota/main/apps/server/compose.yml
   ```

2. Create `.env` with your domain, the version and three random secrets. `beta` is the newest build. Until the first release it is the only version.

   ```sh
   cat > .env <<EOF
   DOMAIN=colota.example.com
   COLOTA_VERSION=beta
   POSTGRES_PASSWORD=$(openssl rand -hex 32)
   DB_PASSWORD=$(openssl rand -hex 32)
   COLOTA_SETUP_TOKEN=$(openssl rand -hex 32)
   EOF
   chmod 600 .env
   ```

3. Start everything. The database gets its role and password on this first start, and Caddy gets the certificate for your domain.

   ```sh
   docker compose up -d
   ```

4. Open `https://<your domain>` and enter the setup token (`grep SETUP_TOKEN .env`). Create the admin account. Moving from another server? Put its backup into `backups` and give it to the server's user (see [Backup](#backup)), then choose **Restore from a backup** instead. That finishes the setup.
5. The check step tests HTTPS, the proxy, the upload limit, the database, the clocks, the backup folder and, with `COLOTA_SMTP_HOST` set, the login at the mail server. If the proxy row fails, put the `TRUST_PROXY` line it shows into `.env` and run `docker compose up -d`.
6. Install Colota on the phone and scan the QR code of the phone step with the phone's camera. If the setup is open on that phone, tap **Open in Colota** instead. Later phones are added under **Settings** › **Phones** › **Add a phone**.
7. In the last step, choose **From another app** to import a Dawarich export next. The import is also under **Settings** › **Export & import**.

Only Caddy is reachable from outside. Don't add `ports` to `colota` or `db`: Docker opens published ports past firewalls such as ufw, and the server speaks plain HTTP.

## Settings

Put `TRUST_PROXY`, `TZ`, `COLOTA_USER_STORAGE_MB` and the `COLOTA_SMTP_` settings into `.env` and run `docker compose up -d`. Put a value with a `$` or `#` in single quotes. `compose.yml` sets the others.

| Variable | Default | Description |
| --- | --- | --- |
| `DATABASE_URL` | required | PostgreSQL 16 or newer. The role must not be a superuser or have `BYPASSRLS` |
| `TRUST_PROXY` | none | Addresses or ranges of the reverse proxies, separated by commas, or one of `loopback`, `linklocal` and `uniquelocal`. Without it, everyone behind the proxy shares one login limit |
| `COLOTA_SETUP_TOKEN` | none | Asked for at the first setup. Without it, whoever opens the server first creates the admin account |
| `COLOTA_USER_STORAGE_MB` | `10240` | Most a user may store. `10240` is 10 GB |
| `COLOTA_URL` | none | The server's `https://` address. The reset command prints whole links with it, and Forgot password? needs it to mail one |
| `TZ` | `UTC` | Time zone of the scheduled backup, such as `Europe/Berlin` |
| `COLOTA_SMTP_HOST` | none | Mail server. Each account gets an email when a phone is paired with it, when its email changes and, if switched on under **Settings**, **Phones**, when a phone sends nothing for 24 hours. With `COLOTA_URL` it also mails reset links from Forgot password?. Without it no mail is sent |
| `COLOTA_SMTP_PORT` | by security | `587` for `starttls`, `465` for `tls`, `25` for `off` |
| `COLOTA_SMTP_SECURITY` | `starttls` | `starttls`, `tls` or `off` |
| `COLOTA_SMTP_USERNAME`, `COLOTA_SMTP_PASSWORD` | none | Login at the mail server, both or neither |
| `COLOTA_SMTP_FROM` | none | Required with a host, such as `Colota <colota@example.com>` |

Admins pick the basemap and add layers, map styles or raster tiles, in the browser under **Settings**, **Map**. A style's tiles, fonts and icons must come from its own host, and every map's server must allow CORS. Hillshade and 3D terrain load elevation data from `maps.mxd.codes`. Beside another basemap they are off until an admin allows them there.

## Forgotten Password

With `COLOTA_SMTP_HOST` and `COLOTA_URL` set, Forgot password? on the sign-in page mails a reset link. Admins also create reset links under **Users**. If no other admin can, create one on the server:

```sh
docker compose run --rm colota admin.cjs reset-password you@example.com
```

The link works for one hour. Phones stay paired. The browser can only unlock the history again after the phone has asked for the new password.

## Removing a User

```sh
docker compose run --rm colota admin.cjs remove-user anna@example.com
```

This shows what the account holds. With `--yes` at the end it deletes the account with its history. Older backups still contain it, and restoring one brings it back. An admin can't be removed.

## Updating

The server asks `colota.app` when it starts and then once a day for the newest version, and admins see a newer one under **Settings**, **Updates**. The request names neither your version nor your users, and GitHub, which hosts `colota.app`, sees the IP address of your server. **Check for new versions** on that page switches it off. The server never updates itself.

Note the commit your version was built from, in case you want to go back to it:

```sh
docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' colota-server
```

Then download the new version and start it. The first line also replaces `compose.yml`, so skip it if you changed the file:

```sh
curl -fsSLO https://raw.githubusercontent.com/dietrichmax/colota/main/apps/server/compose.yml
docker compose pull
docker compose up -d
```

When an update changes the database, the server first saves it as a backup in `backups` and changes it only then. If it can't write that backup, it changes nothing and doesn't start, and `docker compose logs colota` says why. **Settings**, **Updates** then shows when the update to the running version changed the database and the backup before it.

The version before doesn't start on a database the update changed. To go back to it:

1. Note the backup's name: the newest file the list calls "before the update to", or the `Saved ... before the update` line in `docker compose logs colota`.
2. Set `COLOTA_VERSION` in `.env` to the commit you noted. Every build is published under its commit.
3. Stop the server and empty the database:

   ```sh
   docker compose stop colota
   docker compose exec db psql -U postgres -c "drop database colota" -c "create database colota owner colota"
   ```

4. Restore the backup and start:

   ```sh
   docker compose run --rm colota admin.cjs restore colota-2026-12-13-030000-000.backup
   docker compose up -d
   ```

Whatever came after the update is gone then, as after any restore. To update again later, set `COLOTA_VERSION` back to `beta`.

## Backup

The server backs itself up every day at 03:00 and keeps the last 14 of these scheduled backups. Under **Settings**, **Backups** you can make it weekly or turn it off, pick the hour and keep more or fewer, with your password. The time is in the server's time zone, so set `TZ` for another one than UTC. A server that was off at that time makes the backup when it starts, and a backup that failed is tried again an hour later. Each backup is one file in `backups`, such as `colota-2026-12-13-030000-000.backup`, with every account and its phones, sessions and encrypted history.

**Back up now** on that page makes a backup by hand, and so does this command:

```sh
docker compose run --rm colota admin.cjs backup
```

Backups made by hand, before a restore or before an update stay until you delete them. The server keeps running while it backs up.

A backup on the same disk goes with it, so copy the files to another machine. Only the server's user may read them, so copy them as root and only with a tool that encrypts them, such as restic: a backup holds every account's email, the hash of its password and its recovery key wrapped with the password, so anyone who has the file can guess the passwords offline.

To restore a backup on this server, pick it under **Settings**, **Backups** and enter your password. To restore one on another server, put the file into its `backups` and give it to the server's user:

```sh
sudo chown 65532:65532 backups/colota-2026-12-13-030000-000.backup
```

On a new server installed up to step 3, then choose **Restore from a backup** on the first page. On one that doesn't start, run the restore instead:

```sh
docker compose run --rm colota admin.cjs restore colota-2026-12-13-030000-000.backup
```

The server then holds exactly what the backup holds, except live links and the trash, and whatever came after it is gone. The trash comes back empty, so what lay in it at the backup shows in the history again. Before it replaces anything, the server saves the current state as a backup of its own, and a restore that fails changes nothing else. Requests to the server can fail while the restore runs, and it needs free disk space of about three times the database's size. A backup from an older version is brought up to date as it is restored. One from a newer version needs that version or a later one, and the list names it.

Access, the backup schedule, the update check and the maps come back as they were then too: a phone or browser removed since can get in again, and a changed password is the old one again, so remove them and change it again after the restore. A phone paired since the backup has to be paired again. Every live link ends, so share a new one if you still need it. Hidden photos are the ones hidden at the backup. Backups don't contain Immich API keys, so everyone has to connect Immich again under **Settings**, **Photos**. The recording phone notices the restore at its next sync and sends the points the backup lacks again.

## What the Server Sees

- Which days have points and how much data each day holds, but no positions
- When a live link runs and how often its phone sends, but not where it is, and the address of everyone who opens the link
- With Immich connected, each user's Immich API key and their photos with times and locations while they pass through. An uploaded photo without a location can carry a position from the history. The server stores the key only encrypted, and it neither stores nor logs the photos. An admin chooses the Immich the keys are sent to, and changing its address deletes them. Backups don't contain them
- The web UI is served by the server. Whoever takes over the server can change it and catch the password at the next sign-in or unlock in the browser. The app is not affected
- The map in the browser loads tiles from `maps.mxd.codes` or the basemap or layer an admin set, which sees the viewer's address and the areas shown. While hillshade or 3D terrain is on, `maps.mxd.codes` sees them too

## Development

The server is not an npm workspace. Run everything from this folder:

```sh
npm ci
npm run dev       # the API on port 3000, reads .env
npm run dev:web   # the web UI on port 5173, forwards /api to port 3000
npm test          # needs PostgreSQL 16 or newer, see TEST_DATABASE_URL
```

The tests connect as a superuser (`TEST_DATABASE_URL`, default `postgres://postgres:postgres@localhost:5432/postgres`) and create and drop their own role and database.

## License

[AGPL-3.0-or-later](../../LICENSE)
