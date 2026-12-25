# Colota Server

Keeps the history of the [Colota](https://colota.app) app and shows it in the browser. The phone encrypts every point before it uploads it, so the server stores only ciphertext and can't read positions.

Not released yet. Until the first release an update can still mean starting with an empty database. Keep the history on the phone as your main copy.

**Reference:** [API.md](API.md) (the phone's routes) · [FORMATS.md](FORMATS.md) (signed objects and encryption)

## Requirements

- A server with Docker and Docker Compose
- A domain with an A or AAAA record for that server
- Ports 80 and 443 open

## Installation

1. Clone the repository and create a folder for the deployment next to it, with a folder for backups that the server's user (65532) may write to:

   ```sh
   git clone https://github.com/dietrichmax/colota.git
   mkdir -p colota-server/backups && cd colota-server
   sudo chown 65532:65532 backups
   ```

2. Create `.env` with your domain and three random secrets:

   ```sh
   cat > .env <<EOF
   DOMAIN=colota.example.com
   POSTGRES_PASSWORD=$(openssl rand -hex 32)
   DB_PASSWORD=$(openssl rand -hex 32)
   SETUP_TOKEN=$(openssl rand -hex 32)
   EOF
   ```

3. Create `compose.yml`:

   ```yaml
   services:
     colota:
       build:
         context: ../colota
         dockerfile: apps/server/Dockerfile
       restart: unless-stopped
       environment:
         DATABASE_URL: postgres://colota:${DB_PASSWORD}@db:5432/colota
         TRUST_PROXY: 172.16.0.0/12
         COLOTA_SETUP_TOKEN: ${SETUP_TOKEN}
         COLOTA_URL: https://${DOMAIN}
       depends_on:
         db:
           condition: service_healthy
       volumes:
         - ./backups:/backups
       read_only: true
       cap_drop:
         - ALL
       security_opt:
         - no-new-privileges:true

     db:
       image: postgres:19
       restart: unless-stopped
       environment:
         POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
       volumes:
         - db:/var/lib/postgresql
       healthcheck:
         test: pg_isready -U postgres
         interval: 5s
         retries: 10

     caddy:
       image: caddy:2
       restart: unless-stopped
       ports:
         - "80:80"
         - "443:443"
         - "443:443/udp"
       environment:
         DOMAIN: ${DOMAIN}
       volumes:
         - ./Caddyfile:/etc/caddy/Caddyfile:ro
         - caddy:/data

   volumes:
     db:
     caddy:
   ```

4. Create `Caddyfile`. Caddy gets the certificate and forwards to the server:

   ```
   {$DOMAIN} {
   	header Strict-Transport-Security "max-age=31536000"
   	reverse_proxy colota:3000
   }
   ```

5. Start the database and create the server's role. The server refuses to start as a superuser, because row-level security keeps households apart and a superuser skips it.

   ```sh
   docker compose up -d --wait db
   . ./.env
   docker compose exec db psql -U postgres \
     -c "create role colota login password '$DB_PASSWORD'" \
     -c "create database colota owner colota"
   ```

6. Build and start everything. The first build takes a few minutes.

   ```sh
   docker compose up -d --build
   ```

7. Open `https://<your domain>` and enter the setup token (`grep SETUP_TOKEN .env`). Create the admin account. Moving from another server? Put its backup into `backups` and give it to the server's user (see [Backup](#backup)), then choose **Restore from a backup** instead. That finishes the setup.
8. The check step tests HTTPS, the proxy, the upload limit, the database, the clocks and, with `COLOTA_SMTP_HOST` set, the login at the mail server. If the proxy row fails, put the `TRUST_PROXY` value it shows into `compose.yml` and run `docker compose up -d`.
9. Install Colota on the phone and scan the QR code of the phone step with the phone's camera. If the setup is open on that phone, tap **Open in Colota** instead. Later phones are added under **Settings** › **Devices & access** › **Add a phone**.
10. In the last step, choose **Another app** to import a Dawarich export next. The import is also under **Settings** › **Export & import**.

Only Caddy is reachable from outside. Don't add `ports` to `colota` or `db`: Docker opens published ports past firewalls such as ufw, and the server speaks plain HTTP.

## Settings

| Variable | Default | Description |
| --- | --- | --- |
| `DATABASE_URL` | required | PostgreSQL 16 or newer. The role must not be a superuser or have `BYPASSRLS` |
| `PORT` | `3000` | Port the server listens on |
| `TRUST_PROXY` | none | Addresses or ranges of the reverse proxies, separated by commas, or one of `loopback`, `linklocal` and `uniquelocal`. Without it, everyone behind the proxy shares one login limit |
| `COLOTA_SETUP_TOKEN` | none | Asked for at the first setup. Without it, whoever opens the server first creates the admin account |
| `COLOTA_USER_STORAGE_MB` | `10240` | Most a user may store. `10240` is 10 GB |
| `COLOTA_URL` | none | The server's `https://` address. The reset command prints whole links with it, and Forgot password? needs it to mail one |
| `COLOTA_BACKUP_DIR` | `/backups` | Folder in the container that backups are written to and restored from |
| `TZ` | `UTC` | Time zone of the scheduled backup, such as `Europe/Berlin` |
| `COLOTA_SMTP_HOST` | none | Mail server for the email each account gets when a phone is paired with it, when its email changes or when a phone ticked in Devices & access sends nothing for 24 hours, and for reset links from Forgot password?, which also need `COLOTA_URL`. Without it no mail is sent |
| `COLOTA_SMTP_PORT` | by security | `587` for `starttls`, `465` for `tls`, `25` for `off` |
| `COLOTA_SMTP_SECURITY` | `starttls` | `starttls`, `tls` or `off` |
| `COLOTA_SMTP_USERNAME`, `COLOTA_SMTP_PASSWORD` | none | Login at the mail server, both or neither |
| `COLOTA_SMTP_FROM` | none | Required with a host, such as `Colota <colota@example.com>` |

Admins pick the basemap and add layers, map styles or raster tiles, in the browser under **Settings**, **Map**. A style's tiles, fonts and icons must come from its own host, and every map's server must allow CORS.

## Forgotten Password

With `COLOTA_SMTP_HOST` and `COLOTA_URL` set, Forgot password? on the sign-in page mails a reset link. Admins also create reset links under **Users**. If no other admin can, create one on the server:

```sh
docker compose run --rm colota admin.cjs reset-password you@example.com
```

The link works for one hour. Phones stay paired. The browser can only unlock the history again after the phone has asked for the new password.

## Updating

Note the commit you run, which is the version to go back to, then pull, build and start:

```sh
git -C ../colota rev-parse --short HEAD
git -C ../colota pull
docker compose up -d --build
```

When an update changes the database, the server first saves it as a backup in `backups` and changes it only then. If it can't write that backup, it changes nothing and doesn't start, and `docker compose logs colota` says why. **Settings**, **Backups and updates** then shows when the update to the running version changed the database and the backup before it.

The version before doesn't start on a database the update changed. To go back to it:

1. Note the backup's name: the newest file the list calls "before the update to", or the `Saved ... before the update` line in `docker compose logs colota`.
2. Build the version before with the commit you noted:

   ```sh
   git -C ../colota checkout <commit>
   docker compose build colota
   ```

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

Whatever came after the update is gone then, as after any restore. To update again later, run `git -C ../colota switch main` before the pull.

## Backup

The server backs itself up every day at 03:00 and keeps the last 14 of these scheduled backups. Under **Settings**, **Backups and updates** you can make it weekly or turn it off, pick the hour and keep more or fewer, with your password. The time is in the server's time zone, so set `TZ` for another one than UTC. A server that was off at that time makes the backup when it starts, and a backup that failed is tried again an hour later. Each backup is one file in `backups`, such as `colota-2026-12-13-030000-000.backup`, with every account and its phones, sessions and encrypted history.

**Back up now** on that page makes a backup by hand, and so does this command:

```sh
docker compose run --rm colota admin.cjs backup
```

Backups made by hand, before a restore or before an update stay until you delete them. The server keeps running while it backs up.

A backup on the same disk goes with it, so copy the files to another machine. Only the server's user may read them, so copy them as root and only with a tool that encrypts them, such as restic: a backup holds every account's email, the hash of its password and its recovery key wrapped with the password, so anyone who has the file can guess the passwords offline.

To restore a backup on this server, pick it under **Backups and updates** and enter your password. To restore one on another server, put the file into its `backups` and give it to the server's user:

```sh
sudo chown 65532:65532 backups/colota-2026-12-13-030000-000.backup
```

On a new server installed up to step 6, then choose **Restore from a backup** on the first page. On one that doesn't start, run the restore instead:

```sh
docker compose run --rm colota admin.cjs restore colota-2026-12-13-030000-000.backup
```

The server then holds exactly what the backup holds, except live links, and whatever came after it is gone. Before it replaces anything, the server saves the current state as a backup of its own, and a restore that fails changes nothing else. Requests to the server can fail while the restore runs, and it needs free disk space of about three times the database's size. A backup from an older version is brought up to date as it is restored. One from a newer version needs that version or a later one, and the list names it.

Access, the backup schedule and the maps come back as they were then too: a phone or browser removed since can get in again, and a changed password is the old one again, so remove them and change it again after the restore. A phone paired since the backup has to be paired again. Every live link ends, so share a new one if you still need it. The recording phone notices the restore at its next sync and sends the points the backup lacks again.

## What the Server Sees

- Which days have points and how much data each day holds, but no positions
- When a live link runs and how often its phone sends, but not where it is, and the address of everyone who opens the link
- The web UI is served by the server. Whoever takes over the server can change it and catch the password at the next sign-in or unlock in the browser. The app is not affected
- The map in the browser loads tiles from `maps.mxd.codes` or the basemap or layer an admin set, which sees the viewer's address and the areas shown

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
