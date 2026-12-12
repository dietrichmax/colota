# Colota Server

Keeps the history of the [Colota](https://colota.app) app and shows it in the browser. The phone encrypts every point before it uploads it, so the server stores only ciphertext and can't read positions.

Not released yet. Until the first release the database schema changes without a migration, and an update can mean starting with an empty database. Keep the history on the phone as your main copy.

**Reference:** [API.md](API.md) (the phone's routes) · [FORMATS.md](FORMATS.md) (signed objects and encryption)

## Requirements

- A server with Docker and Docker Compose
- A domain with an A or AAAA record for that server
- Ports 80 and 443 open

## Installation

1. Clone the repository and create a folder for the deployment next to it:

   ```sh
   git clone https://github.com/dietrichmax/colota.git
   mkdir colota-server && cd colota-server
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

7. Open `https://<your domain>` and enter the setup token (`grep SETUP_TOKEN .env`). Create the admin account.
8. The check step tests HTTPS, the proxy, the upload limit, the database, the clocks and, with `COLOTA_SMTP_HOST` set, the login at the mail server. If the proxy row fails, put the `TRUST_PROXY` value it shows into `compose.yml` and run `docker compose up -d`.
9. Scan the QR code of the phone step with the Colota app. Later phones are added under **Settings** › **Add a phone**.
10. In the last step, choose **Another app** to import a Dawarich export next. The import is also under **Settings** › **Export & import**.

Only Caddy is reachable from outside. Don't add `ports` to `colota` or `db`: Docker opens published ports past firewalls such as ufw, and the server speaks plain HTTP.

## Settings

| Variable | Default | Description |
| --- | --- | --- |
| `DATABASE_URL` | required | PostgreSQL 16 or newer. The role must not be a superuser or have `BYPASSRLS` |
| `PORT` | `3000` | Port the server listens on |
| `TRUST_PROXY` | none | Addresses or ranges of the reverse proxies, separated by commas, or one of `loopback`, `linklocal` and `uniquelocal`. Without it, everyone behind the proxy shares one login limit |
| `COLOTA_SETUP_TOKEN` | none | Asked for at the first setup. Without it, whoever opens the server first creates the admin account |
| `COLOTA_USER_STORAGE_MB` | no limit | Most a user may store |
| `COLOTA_URL` | none | The server's `https://` address. The reset command prints whole links with it |
| `COLOTA_SMTP_HOST` | none | Mail server for the email each account gets when a phone is paired with it or when a phone ticked in Devices & access sends nothing for 24 hours. Without it no mail is sent |
| `COLOTA_SMTP_PORT` | by security | `587` for `starttls`, `465` for `tls`, `25` for `off` |
| `COLOTA_SMTP_SECURITY` | `starttls` | `starttls`, `tls` or `off` |
| `COLOTA_SMTP_USERNAME`, `COLOTA_SMTP_PASSWORD` | none | Login at the mail server, both or neither |
| `COLOTA_SMTP_FROM` | none | Required with a host, such as `Colota <colota@example.com>` |

## Forgotten Password

Admins create reset links under **Users**. If no other admin can, create one on the server:

```sh
docker compose run --rm colota admin.cjs reset-password you@example.com
```

The link works for one hour. Phones stay paired. The browser can only unlock the history again after the phone has asked for the new password.

## Updating

1. Pull and check whether the schema changed:

   ```sh
   git -C ../colota pull
   git -C ../colota diff --stat ORIG_HEAD -- apps/server/src/db/migrations.ts
   ```

2. If the second command printed anything, the schema changed. The server doesn't notice that by itself, so empty the database first:

   ```sh
   docker compose stop colota
   docker compose exec db psql -U postgres -c "drop database colota" -c "create database colota owner colota"
   ```

3. Build and start:

   ```sh
   docker compose up -d --build
   ```

After an emptied database, run the setup and pair the phone again.

## Backup

```sh
docker compose exec db pg_dump -U postgres colota > colota-$(date +%F).sql
```

To restore, stop `colota`, create an empty database as in step 2 of Updating and load the dump as `postgres`:

```sh
docker compose exec -T db psql -U postgres colota < colota-2026-12-06.sql
```

The dump holds the recovery key wrapped with your password. Anyone who has it can guess the password offline, so keep it as private as the password.

## What the Server Sees

- Which days have points and how much data each day holds, but no positions
- When a live link runs and how often its phone sends, but not where it is, and the address of everyone who opens the link
- The web UI is served by the server. Whoever takes over the server can change it and catch the password at the next unlock in the browser. The app is not affected
- The map in the browser loads tiles from `maps.mxd.codes`, which sees the viewer's address and the areas shown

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
