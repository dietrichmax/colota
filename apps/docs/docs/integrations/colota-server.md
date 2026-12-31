---
title: "Colota Server"
description: "Installation, pairing a phone and adding people"
metaTitle: "Self-hosted location history for Android"
metaDescription: "Install Colota Server with Docker Compose, pair the Colota app with a QR code and open your encrypted location history in the browser."
draft: true
---

Colota Server keeps the history of the Colota app and shows it in the browser. The phone encrypts every point before it uploads it, so the server can't read positions. [What the server can read](colota-server-reference.md#what-the-server-can-read) lists what it does see.

## Before you start

- A server with Docker and Docker Compose 2.23.1 or newer
- A domain that points to it
- Ports 80 and 443 open
- A phone with a screen lock and Colota newer than 1.23.0

If you already run a reverse proxy or want to use your own PostgreSQL, read [Your own reverse proxy](#your-own-reverse-proxy) or [Using your own PostgreSQL](colota-server-postgres.md) before step 3.

## Setup

### 1. Download the compose file

```sh
mkdir -p colota-server/backups && cd colota-server
sudo chown 65532:65532 backups
curl -fsSLO https://raw.githubusercontent.com/dietrichmax/colota/main/apps/server/compose.yml
```

It starts the server, PostgreSQL and Caddy, which gets the certificate for your domain. The server runs as user 65532 and writes its backups to `backups`.

### 2. Create the settings

Replace `colota.example.com` with your domain:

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

[Environment variables](colota-server-reference.md#environment-variables) lists the optional settings, such as the mail server.

### 3. Start the server

```sh
docker compose up -d
```

### 4. Set it up in the browser

1. Open `https://colota.example.com` with your domain
2. Enter the setup token. `grep SETUP_TOKEN .env` shows it
3. Create the admin account. The password needs at least 12 characters
4. Wait for the checks. A failed one shows how to fix it

The next step shows a QR code for your phone.

### 5. Pair your phone

1. Install [Colota](/install) on the phone
2. Scan the QR code with the phone's camera. If the setup is open on that phone, tap **Open in Colota** instead
3. Tap **Pair**. Colota shows the server with the email of your account. Then tap **Create account**
4. Tap **Show words** and write the 24 recovery words down. They hide again when you leave the app or the screen turns off. Colota asks for some of them
5. Enter the password of your account under **Password unlock** and tap **Set up**. The browser can then open your history with it

> [!WARNING]
>
> Keep the recovery words. If you lose the phone, only they or your password open the history again. After a password reset, only the words do. The server's admin can't help.

Colota now uploads the history on the phone. If tracking is off, tap **Start tracking** on the Dashboard to record new points. They upload as set under **Settings › Tracking & sync**. An endpoint under **Settings › Connection** keeps getting them too.

### 6. Bring your older history

The last step asks where your older locations are:

| Source                                          | Where to import it                                                |
| ----------------------------------------------- | ----------------------------------------------------------------- |
| [Google Timeline](../guides/google-timeline.md) | In the app                                                        |
| GPX, GeoJSON, KML or CSV files                  | In the app, see [Data import](../guides/data-import.md)           |
| Dawarich, under **From another app** there      | In the browser, now or later under **Settings › Export & import** |

## Another phone

An account records from one phone at a time. To move it to a new one:

1. On the old phone, open **Settings › Colota Server**, tap **Sync now** and wait for the upload. Points it hasn't sent stay on it
2. In the browser, open **Settings › Phones** and select **Add a phone**. Enter your password to see the code
3. Scan the code with the new phone and tap **Pair**
4. Enter your password and tap **Move to this phone**. Without Password unlock, Colota also asks for the recovery words

The old phone stops syncing. Tap **Start tracking** on the new one.

## Other people

Each person gets their own account and can't see the history of the others.

1. As an admin, open **Settings › Users** and select **Create invite link**
2. Send the link. It works once, for 7 days
3. The person creates an account with it and adds their phone under **Settings › Phones**

To delete an account later, see [Removing a user](colota-server-reference.md#removing-a-user).

## Your own reverse proxy

1. Remove the `caddy` service, the `caddy` config and the `caddy` volume from `compose.yml`
2. Connect your proxy to the server:
   - **Proxy in Docker** - After step 3, add its container to the network `colota-server_default` and forward to `http://colota-server:3000`
   - **Proxy on the host** - Add `ports: ["127.0.0.1:3000:3000"]` to the `colota` service and forward to `http://127.0.0.1:3000`
3. Pass on `Host` and `X-Forwarded-For` and allow uploads of 5 MB, or 101 MB to [upload photos to Immich](colota-server-reference.md#photos-from-immich)

The checks in step 4 show whether the server trusts your proxy. See [Behind a reverse proxy](colota-server-reference.md#behind-a-reverse-proxy).

## Next steps

- [Copy the backups](colota-server-reference.md#backups) to another machine
- [Update the server](colota-server-reference.md#updates)
