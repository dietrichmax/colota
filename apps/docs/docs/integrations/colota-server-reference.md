---
title: "Colota Server Reference"
description: "Environment variables, reverse proxies, limits and the map of Colota Server"
draft: true
---

Every setting is an environment variable of the server's container. [Colota Server](colota-server.md) covers the setup.

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `DATABASE_URL` | - | Required. PostgreSQL connection URL, such as `postgres://colota:secret@db:5432/colota` |
| `PORT` | `3000` | Port to listen on |
| `TRUST_PROXY` | - | Reverse proxies whose `X-Forwarded-For` the server believes, separated by commas: addresses, ranges such as `172.18.0.0/16`, `loopback`, `linklocal` or `uniquelocal` |
| `COLOTA_SETUP_TOKEN` | - | Token the setup form asks for. At most 256 characters |
| `COLOTA_USER_STORAGE_MB` | - | Storage per user in whole MiB, encrypted history and its keys together. No limit when unset |

The server refuses to start when `TRUST_PROXY`, `COLOTA_SETUP_TOKEN` or `COLOTA_USER_STORAGE_MB` is malformed.

## Behind a Reverse Proxy

Without `TRUST_PROXY` the server sees the proxy's address on every request, so all users share one network limit. The server logs a warning when `X-Forwarded-For` arrives from an address it doesn't trust.

| Proxy                                              | `TRUST_PROXY`                                 |
| -------------------------------------------------- | --------------------------------------------- |
| A container in the server's Docker network         | The network's subnet, such as `172.18.0.0/16` |
| On the Docker host, connecting to a published port | The network's gateway, such as `172.18.0.1`   |
| On the same machine, without Docker                | `loopback`                                    |

> [!WARNING]
>
> Don't publish the server's port while the whole subnet is trusted. A request to a published port arrives from the gateway, which is inside the subnet, so its sender could set their own `X-Forwarded-For`.

## Limits

| Limit                                                               | Value                         |
| ------------------------------------------------------------------- | ----------------------------- |
| Logins, setup, invites and pairing per network                      | 30 attempts in 15 minutes     |
| Logins per account and network                                      | 10 attempts in 15 minutes     |
| Logins per account                                                  | 100 attempts in 15 minutes    |
| Logins from a browser that logged in to the account before          | 10 attempts in 15 minutes     |
| Password checks                                                     | 2 at once, 20 waiting         |
| Uploads per phone, including registration, phone switch and deletes | 180 in 15 minutes, 4 MiB each |
| History reads per phone                                             | 300 in 15 minutes             |
| Stored per user and day                                             | 8 MiB                         |

A network is one IPv4 address or one IPv6 /64. A refused request gets `429` with `Retry-After`. An upload past `COLOTA_USER_STORAGE_MB` or the daily size gets `over_quota` instead.

## Map

The browser loads the map tiles, fonts and icons straight from `maps.mxd.codes`. Colota Server never learns which areas are viewed. The tile server sees the viewer's IP address, the address of your Colota Server and the areas around the shown day.

See [Using Your Own PostgreSQL](colota-server-postgres.md) for the database.
