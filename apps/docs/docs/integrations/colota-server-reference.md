---
title: "Colota Server reference"
description: "Environment variables, reverse proxies, limits, the map, photos, backups, updates and what Colota Server can read"
draft: true
---

Every setting is an environment variable of the server's container. [Colota Server](colota-server.md) covers the setup.

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `DATABASE_URL` | - | Required. PostgreSQL connection URL, such as `postgres://colota:secret@db:5432/colota` |
| `PORT` | `3000` | Port to listen on |
| `TRUST_PROXY` | - | Reverse proxies whose `X-Forwarded-For` the server believes, separated by commas: addresses, ranges such as `172.18.0.0/16`, `loopback`, `linklocal` or `uniquelocal` |
| `COLOTA_SETUP_TOKEN` | - | Token the setup form asks for. At most 256 characters |
| `COLOTA_USER_STORAGE_MB` | `10240` | Storage per user for the encrypted history, in whole MiB. The default is 10 GB |
| `COLOTA_URL` | - | The address you open the server at, such as `https://colota.example.com`, without a path. HTTP only for `localhost`, `127.0.0.1` or `[::1]`. The reset command and Forgot password? make their links with it, and the emails name it |
| `COLOTA_BACKUP_DIR` | `/backups` | Folder in the container that backups are written to and restored from. Mount a folder there that user 65532 may write to |
| `TZ` | `UTC` | Time zone of the scheduled backup, such as `Europe/Berlin` |
| `COLOTA_SMTP_HOST` | - | Mail server. With it, each account gets an email when a phone is paired with it, so a phone someone else paired doesn't go unseen, and its old address gets one when the email changes. It also emails the owner of a phone that sends nothing for 24 hours, which is switched on per phone under **Settings**, **Phones**, and with `COLOTA_URL` mails reset links from Forgot password? |
| `COLOTA_SMTP_PORT` | `587` | `465` with `tls` and `25` with `off` |
| `COLOTA_SMTP_SECURITY` | `starttls` | `starttls`, `tls` or `off`. Use `off` only for a mail server on the same machine or network |
| `COLOTA_SMTP_USERNAME`, `COLOTA_SMTP_PASSWORD` | - | Login at the mail server, both or neither |
| `COLOTA_SMTP_FROM` | - | The sender, such as `Colota <colota@example.com>`. Required with a host |

The server refuses to start when `TRUST_PROXY`, `COLOTA_SETUP_TOKEN`, `COLOTA_USER_STORAGE_MB` or `COLOTA_URL` is malformed, or when a `COLOTA_SMTP_` setting is malformed or set without a host. A mail that fails is logged with its error code and not sent again.

## Behind a reverse proxy

Without `TRUST_PROXY` the server sees the proxy's address on every request, so all users share one network limit. The server logs a warning when `X-Forwarded-For` arrives from an address it doesn't trust.

| Proxy                                              | `TRUST_PROXY`                                 |
| -------------------------------------------------- | --------------------------------------------- |
| A container in the server's Docker network         | The network's subnet, such as `172.18.0.0/16` |
| On the Docker host, connecting to a published port | The network's gateway, such as `172.18.0.1`   |
| On the same machine, without Docker                | `loopback`                                    |

`compose.yml` already trusts `172.16.0.0/12`, which usually covers the first two rows.

> [!WARNING]
>
> Publish the server's port only on `127.0.0.1` while the whole subnet is trusted. A request to a published port arrives from the gateway, which is inside the subnet, so anyone who reaches the port could set their own `X-Forwarded-For`.

## Limits

| Limit | Value |
| --- | --- |
| Logins, setup, invites, reset links and pairing per network | 30 attempts in 15 minutes |
| Reset links mailed per address | 3 in 15 minutes |
| Logins per account and network | 10 attempts in 15 minutes |
| Logins per account | 100 attempts in 15 minutes |
| Logins from a browser that logged in to the account before | 10 attempts in 15 minutes |
| Password checks | 2 at once, 20 waiting |
| Uploads per phone, including registration, phone switch, deletes, live links and places | 180 in 15 minutes, 4 MiB each |
| History and place reads per phone | 300 in 15 minutes |
| Import uploads per signed-in user | 180 in 15 minutes, 4 MiB each |
| History reads, the user list, name changes, browser sign-outs, live links and places per signed-in user | 300 in 15 minutes |
| Photo requests per signed-in user | 3000 in 15 minutes |
| Photo uploads per signed-in user | 1000 in 15 minutes, 100 MiB each |
| Stored per user and day | 8 MiB |
| Upload checks of the setup per admin | 10 in 15 minutes, 4 MiB each |
| Live link views per network | 300 in 15 minutes |
| Live links per user | 3 at once, 8 MiB each |

A network is one IPv4 address or one IPv6 /64. A refused request gets `429` with `Retry-After`. An upload past `COLOTA_USER_STORAGE_MB` or the daily size gets `over_quota` instead.

**Settings**, **Backups** shows an admin how full the disk is that the container runs on, and the one with the backups if that is another. The first usually holds the database too. A database on a different disk or machine isn't shown.

## Errors

When a request fails on the server, its log line starts with an error ID such as `Error 0a1b2c3d:`. Show details on the History page shows the same ID, so an ID from a bug report leads to the matching log line.

## Changing the email or password

**Settings**, **Account** changes the name, the email and the password. A new email or password asks for the current password. The email is part of the key the password makes, so the browser opens the history's recovery key with the old password and seals it again for the new one before the server stores the change. The history stays readable and the phone needs nothing. Every other browser of the account signs out, an open pairing code ends and paired phones stay. With `COLOTA_SMTP_HOST` set, a changed email mails the old address.

## Resetting a password

A password is reset with a link that works once and for 1 hour. A newer link for the same account replaces the older one.

- With `COLOTA_SMTP_HOST` and `COLOTA_URL` set, **Forgot password?** on the sign-in page mails the link to the account's address. The page answers the same whether an account uses the address or not. Without them it says to ask an admin and shows the reset command.
- An admin opens Users, picks Reset password on the account and confirms. The link is shown once. Admins can reset each other's passwords too.
- If the only admin forgot their password, run the reset command with the account's email. `colota` is the server's service in your Compose file:

```sh
docker compose run --rm colota admin.cjs reset-password anna@example.com
```

With `COLOTA_URL` set, the command prints the whole link. Without it, it prints the part from `/#reset=` on, and you put your server's address in front.

Opening the link asks for a new password. Setting it signs out every browser of that account, ends a pairing code that is still open and signs the browser that set it in. Paired phones stay paired and keep recording. The history stays, but the browser can't open it until Colota on the phone has the new password.

After a reset, check Phones in Settings and remove any phone you don't know.

Whoever has the link can take over the account in the browser, so send it only to its owner. An admin can't read someone else's history with it: the history opens with the password the phone wraps it with.

## Removing a user

If someone no longer wants to use your server, or asks you to delete their data, remove their account on the server:

```sh
docker compose run --rm colota admin.cjs remove-user anna@example.com
```

The command shows what the account holds and deletes nothing yet. Run it again with `--yes` at the end to delete the account for good, with its history, places, trip edits, trash, phones, live links and Immich key. The server can keep running. The account's browsers sign out and its live links end at once.

The points on the phone and the photos in Immich stay. Colota on the phone then says that the server no longer accepts it, and the user can unpair it there. The email can be used for a new account.

An admin can't be removed. Older backups still contain the account, and restoring one brings it back. While scheduled backups are on, the server deletes the oldest of them. Delete those made by hand, before a restore or before an update yourself in `COLOTA_BACKUP_DIR`.

## Backups

The server backs itself up every day at 03:00 in its time zone (`TZ`) and keeps the last 14 of these scheduled backups. Under **Settings**, **Backups** an admin can make it weekly or turn it off, pick the hour and keep more or fewer. A server that was off at that time makes the backup when it starts. A backup that failed is tried again an hour later. Each backup is one file in `COLOTA_BACKUP_DIR` with every account and its phones, sessions and encrypted history. The server keeps running while it backs up.

**Back up now** on the same page or the backup command makes a backup by hand:

```sh
docker compose run --rm colota admin.cjs backup
```

Backups made by hand, before a restore or before an update stay until you delete them.

To restore a backup on this server, pick it under **Settings**, **Backups** and confirm. To restore one on a new server or on one that doesn't start:

1. Put the file into the folder mounted at `COLOTA_BACKUP_DIR` and give it to the server's user with `sudo chown 65532:65532 <file>`.
2. On a new server, open it and choose **Restore from a backup** on the first page, after the setup token if it asks for one. On a server that doesn't start, run the restore with the file's name:

   ```sh
   docker compose run --rm colota admin.cjs restore colota-2026-12-13-030000-000.backup
   ```

The server then holds exactly what the backup holds, except live links and the trash. The trash comes back empty, so what lay in it at the backup shows in the history again. The server first saves the current state as a backup of its own, and a restore that fails changes nothing else. Requests to the server can fail while the restore runs, and it needs free disk space of about three times the database's size. A backup from an older version is brought up to date as it is restored. One from a newer version needs that version or a later one, and the list names it.

Access, the backup schedule, the update check and the maps come back as they were at the backup. A phone or browser removed since then can get in again and a changed password is the old one again, so remove them and change it again after the restore. A phone paired since then has to be paired again. Every live link ends, so share a new one if you still need it. Backups don't contain Immich API keys, so everyone has to connect Immich again under **Settings**, **Photos**. Hidden photos are the ones hidden at the backup. The recording phone notices the restore at its next sync and sends the points the backup lacks again.

> [!WARNING]
>
> A backup holds every account's password hash and its recovery key wrapped with the password, so anyone with the file can guess the passwords offline. Copy backups to another machine only with a tool that encrypts them, such as restic.

## Updates

The server asks `colota.app` for the newest version when it starts and then once a day. Admins see a newer one under **Settings**, **Updates**. The server never updates itself. The request doesn't contain your version or anything about your users. GitHub hosts `colota.app` and sees your server's IP address. **Check for new versions** on that page switches the check off.

To update:

1. Note the commit your version was built from, in case you want to go back to it:

   ```sh
   docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' colota-server
   ```

2. Set `COLOTA_VERSION` in `.env` to the new version or leave it at `beta`. Then download and start it. The first line also replaces `compose.yml`, so skip it if you changed the file:

   ```sh
   curl -fsSLO https://raw.githubusercontent.com/dietrichmax/colota/main/apps/server/compose.yml
   docker compose pull
   docker compose up -d
   ```

When an update changes the database, the server first saves it as a backup in `COLOTA_BACKUP_DIR` and changes it only then. If it can't write that backup, it changes nothing and doesn't start, and its log says why. **Settings**, **Updates** then shows when the update to the running version changed the database and the backup before it.

The version before doesn't start on a database the update changed. To go back to it:

1. Note the backup's name: the newest file the list calls "before the update to", or the `Saved ... before the update` line in the server's log.
2. Set `COLOTA_VERSION` in `.env` to the version you ran before the update, such as `v0.1.0`. After an update of `beta`, set the commit you noted before it.
3. Stop the server and empty its database. With the bundled PostgreSQL:

   ```sh
   docker compose stop colota
   docker compose exec db psql -U postgres -c "drop database colota" -c "create database colota owner colota"
   ```

4. Restore the backup with the version before and start it:

   ```sh
   docker compose run --rm colota admin.cjs restore colota-2026-12-13-030000-000.backup
   docker compose up -d
   ```

Whatever came after the update is gone then, as after any restore.

## Map

The maps load from `maps.mxd.codes` until an admin sets another basemap.

1. Open **Settings**, **Map** and select **Edit** beside **Basemap**.
2. Enter the address of a MapLibre style JSON as **Style URL**, over HTTPS or over HTTP to `localhost`. **Style for dark mode** is optional.
3. Leave **Attribution** empty to show the credits the style names, or enter your own to replace them.
4. Turn on **Hillshade and 3D terrain** if people may use [both](#hillshade-and-3d-terrain) with your basemap. The elevation data for them loads from `maps.mxd.codes`.
5. Select **Save**. A map already open stays as it is until its page loads again.

The style's tiles, fonts and icons must come from its own host. Place names use Noto Sans Bold and may look different or be missing without it. Font files a style names under `font-faces` are not used. Every page names the address to its visitors, so restrict an API key in it to your server's address. To go back to `maps.mxd.codes`, empty both addresses.

### Map layers

An admin can add up to 20 more maps, such as OpenFreeMap or aerial images. Everyone on the server can then switch to them.

1. Open **Settings**, **Map** and select **Add a layer**.
2. Enter a **Name** and pick the **Layer type**.
3. Enter the address, over HTTPS or over HTTP to `localhost`.
4. Enter the credits the provider asks for as **Attribution**. A map style can go without, then its own credits show.
5. For raster tiles set **Min zoom** and **Max zoom** to the levels the provider has tiles for. Further out the map stays empty.
6. Select **Save layer** and reload the page.

| Layer type | Address | Example |
| --- | --- | --- |
| Map style | A MapLibre style JSON, whose tiles, fonts and icons come from its own host | `https://tiles.openfreemap.org/styles/liberty` |
| Raster tiles | Tiles of 256 px, with `{z}`, `{x}` and `{y}` in the URL | `https://tiles.example.org/{z}/{x}/{y}.png` |

With **Attribution** empty, a map style can credit only what is in view, for example for aerial images from many providers. Its `metadata` names a credits file for a source of the style, on the style's own host:

```json
"metadata": { "colota:credits": { "satellite": "https://tiles.example.org/credits.json" } }
```

The file lists the areas with their credit:

```json
{
  "sources": [
    {
      "label": "Example imagery",
      "url": "https://example.org/license",
      "minzoom": 12,
      "maxzoom": 18,
      "bounds": [9, 45, 17, 48]
    }
  ]
}
```

`bounds` is west, south, east and north. `minzoom` and `maxzoom` are the first and last tile zoom the area is drawn at. Only `label` and `bounds` are required. If the file can't be read or has no area in view, the source's own attribution shows.

The layers button on the maps of the history and your places then switches between the basemap and the layers. Each browser remembers its own choice. A live link and the small map you name or edit a place on always show the basemap.

The app has the layers button too, on the maps of the **Dashboard**, **History** and **Trip detail**, once the phone is paired and the server has a layer. There **Basemap** is the map set in the app under **Appearance**, and each phone remembers its own choice. A new layer shows up the next time you open one of them while the app may sync. The app skips layers over HTTP to `localhost`. It sends no `Referer`, so a layer whose API key is restricted to your server's address stays empty in the app. Layers aren't part of [offline maps](/docs/guides/offline-maps).

In a browser, the map's server has to allow requests from other sites (CORS). It sees the address of your Colota Server as the `Referer`, which providers such as OpenStreetMap require. Every visitor can read the basemap's address and each layer's host name. A layer's full address goes only to people who are signed in and to their paired phones.

If the map says **Map unavailable**, the browser couldn't load its style. Check the address, that its server answers and that it allows those requests, then select **Try again**. With layers, the layers button still switches to another map.

### Hillshade and 3D terrain

The layers button also has two switches, which work over the basemap and every layer:

- **Hillshade** shades the slopes under the roads, names and trips.
- **3D terrain** tilts the map and raises mountains to their real height.

Both are off at first, and each browser remembers its own choice. While one is on, the browser loads elevation data for the area shown from `maps.mxd.codes`, which gets it from [Mapterhorn](https://mapterhorn.com). With another basemap the switches are missing until an admin allows them in its settings. A live link and the small map you name or edit a place on don't have them.

If a switch turns itself off with **Elevation data didn't load**, the browser couldn't get it from `maps.mxd.codes`. The rest of the map still works.

## Photos from Immich

With [Immich](https://immich.app) 3.2 or newer connected, a day in the history shows the photos you took at its visits and on its trips. The page of a trip shows them too, and the page of a named place the photos from all your visits there. Photos stay in Immich.

An admin connects Immich once for everyone:

1. Open **Settings**, **Immich** and select **Connect Immich**.
2. Enter the **Address Colota uses**, where the server reaches Immich, such as `http://immich:2283`. Outside your own network it needs HTTPS.
3. Enter the **Address for opening Immich**, where a browser reaches it. Without one, a photo has no **Open in Immich** link.
4. Select **Connect**.

Then each user connects their own account:

1. In Immich, open **Account Settings**, **API Keys** and create a key with the permissions `asset.read`, `asset.view` and `user.read`. Add `asset.upload` to upload photos from Colota.
2. In Colota, open **Settings**, **Photos** and select **Connect Immich**.
3. Paste the key and select **Connect**.

A photo shows at a visit or trip when the time on the camera's clock and the place fit:

| Photo              | Shows                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------- |
| With a location    | Up to 100 m outside a named place, 200 m from a place without a name or 500 m from the trip |
| Without a location | When it names the camera that took it. Screenshots usually name none                        |

To see the photos of a day or a trip on its map, select the layers button and switch on **Photos**. Photos from a visit show at the visit, photos from a trip where you took them. Photos close together show as one picture with a count until you zoom in. Select it to open them. Photos from a trip without a location only show in the list. Each browser remembers whether photos are on.

Only your own photos show, without archived and deleted ones, videos and those a partner shares with you.

The page of a place looks through the months you were there, newest first, until it has found five photos or searched twelve months. **All** or the number on the last photo opens the photos by visit, and **Show older photos** there loads the next twelve months.

To add a photo that doesn't show at a place by itself, select **Add photos** on the page of the place:

- **Around your visits** lists photos taken up to 1 hour before or after a visit and up to 500 m outside the place. Those without a location need to name a camera.
- **All photos** lists your photos of one month, without the hidden ones.

An added photo shows on the page of the place. If it was taken up to 1 hour before or after a visit, it also shows at that visit in the history, and no longer on the trip. You can add a photo to several places. To take it out again, open the photo and select **Remove from** with the name of the place. Adding and removing change nothing in Immich.

With `asset.upload` in your API key, **Add photos** also has **Upload**, which stores photos from your device in Immich and adds them to the place. It takes JPEG, HEIC, PNG and WebP up to 100 MB each. If Immich already has the same file, it isn't stored again, only added to the place. Colota never deletes photos in Immich, so **Remove from** leaves an uploaded one there.

A photo without a location gets the one your history has for the time it was taken. If the history has none for that time or the photo has no date, it gets the center of the place. Immich keeps the added location in a file next to the photo and doesn't change the photo itself. A location the photo already has stays. **Settings**, **Photos**, **Add a missing location when uploading** switches this off.

If a photo is too large for the server, a reverse proxy in front of Colota or Immich probably has a lower limit. Allow 101 MB there, in nginx with `client_max_body_size 101m`.

To leave photos out:

- **Hide in Colota** below an open photo hides it everywhere in Colota. It stays in Immich. **Settings**, **Photos**, **Hidden photos** lists the hidden ones, and **Show again** brings one back.
- **Edit** on the page of a place has **Show photos from Immich here**. Switched off, neither the page nor your visits there in the history show photos. Photos from trips still show. When you merge two places, photos stay off if they were off at either, and photos added to either show at the place that stays.

Hidden photos, added photos and these switches stay when you disconnect Immich, and backups contain them. If you connect a different Immich, the same photos have new IDs there, so hidden ones show again and added ones don't show.

**Disconnect** under **Settings**, **Photos** deletes your key from Colota. It still works in Immich, so delete it there too. **Remove** under **Settings**, **Immich** turns photos off for everyone and deletes every user's key from Colota. Changing the **Address Colota uses** deletes the keys too, since they belong to the Immich at the old address. So does restoring a backup, since backups don't contain the keys. Everyone then has to connect again under **Settings**, **Photos**.

An admin chooses the address every user's key is sent to, so don't leave a browser signed in as admin where others can use it.

## What the server can read

The phone encrypts the history before it uploads it, and so does the browser for an import, so the server never sees a position or an exact time of it. The status each phone shows in **Settings**, **Phones**, such as its app version and whether it tracks, is encrypted the same way. The server does see:

- each user's email and name, their phones' names and when each phone was paired and last used
- each signed-in browser's kind, like Firefox on Linux, and the day it was last used, but not its full User-Agent
- which days hold history, how many points and encrypted blocks each day has, how large they are and when the phone sealed them, which roughly follows when it moved
- which days were deleted and when
- which live links run, from which phone and until when, and how many encrypted blocks each holds and when they arrive, but not the key in the link, so no position
- which blocks an import in the browser wrote and, until that browser signs out, which browser started it
- roughly how many places each user named, from the size of their encrypted list, and how often it changed, but no name and no position
- roughly how many photos each user hid or added to places and how many places show none, from the size of their encrypted list, and how often it changed. The list doesn't tell the server which ones, but it sees which photos **Hidden photos** loads and which ones you upload
- each user's Immich API key while a request passes it on, with the photos, their times and locations and the months your browser asks for. A photo you upload passes through with the location Colota adds, which can be a position from your history. The page of a place asks only for months you were there or added a photo from, and for the month you pick under **All photos**, without naming the place. The key is stored encrypted like the history, so anyone who opens the history with the password or the recovery key can read it too. The server neither stores nor logs the photos
- the IP address of every request, also the phone's on each upload, which tells roughly where it is, and that of everyone who opens a live link. Colota Server writes no access log, but a reverse proxy in front of it may

For reading in the browser the server also keeps each user's recovery key, encrypted with a key derived from their password. Anyone with a copy of the database can try passwords against it offline. A long password makes that slow, and the browser asks for at least 12 characters for every new password.

Signing in also opens the history in that browser. After 30 minutes without use, or when the page reloads, Colota Server asks you to sign in again before it shows anything. A running or paused import keeps it open until the import ends. While it is open, only a new email or password asks for the password again, so sign out on a computer others use.

Without a paired phone, or after a password reset until your phone has taken the new password, there is no history to open. The browser then signs out after 30 minutes without use and stays signed in when the page reloads.

With **Stay signed in for 7 days** the browser doesn't ask in between. The server then also keeps the recovery key for that browser's session, encrypted with a key that never leaves the browser. Signing out deletes it. After 7 days the server deletes it within a minute. Anyone who uses that browser in the meantime sees the whole history.

The phone can also sign a browser in again without the password. Scan the QR code on the **Sign in again** page with the phone's camera, or tap **Open in Colota** there if the browser runs on that phone. Colota opens, names the browser and asks for the screen lock, then sends the recovery key encrypted for that browser alone, so the server passes it on without reading it. A browser on the same phone opens your history once you go back to it. A code works once, for 2 minutes and only for a browser signed in to the same account. Confirm only after you scanned a code on your own screen or tapped the button on your own server, since someone who stole your session in another browser could send you theirs.

A browser is signed out after 30 days without use and 90 days after signing in at the latest. **Settings**, **Account** lists every browser signed in to your account. Sign out there ends that browser's session at once, and a tab of it with the history open closes it within a minute. Like signing out in that browser itself, it doesn't forget the browser: its next login still counts against the limit of a browser that logged in before.

> [!WARNING]
>
> The encryption protects the history from anyone with a copy of the server's data, such as a backup or a stolen disk. It doesn't fully protect it from whoever runs the server or breaks into it: they control the web page you sign in on and can change it to capture your password and read your history. In a browser that stays signed in they don't even need the password. If you run the server, that's you, so keep it updated. If someone invited you, you trust them with your history.

The browser loads the map tiles, fonts and icons straight from `maps.mxd.codes`, or from the basemap or layer an admin set, so Colota Server never learns which areas are viewed. The elevation data for hillshade and 3D terrain always comes from `maps.mxd.codes`, but only while one of them is on. Each of these servers sees the viewer's IP address, the address of your Colota Server and the areas around the shown day and your named places. The font requests also tell the map's server which blocks of 256 characters the names on the map use, so roughly their script.

See [Using your own PostgreSQL](colota-server-postgres.md) for the database.
