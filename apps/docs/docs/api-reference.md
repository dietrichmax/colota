---
title: "API reference"
description: "Requests, batches, responses, errors and retries"
---

Reference for the HTTP requests Colota sends to your server.

## Request

**Method:** `POST` (default) or `GET`

Configure the HTTP method in **Settings › Connection › Request format › HTTP method**.

### POST (default)

**Headers:**

```text {title="Request headers"}
Content-Type: application/json; charset=UTF-8
Accept: application/json
Connection: close
```

Additional headers may be included based on your [authentication](/docs/configuration/authentication) configuration.

**Body:**

This is the body for the default field-mapped format. The Traccar POST and Overland templates and Dawarich in batch mode, send a different shape entirely. Those formats use fixed field names, so the [field mapping](/docs/configuration/request-format) does not apply to them and both add a `device_id` key. See [API templates](/docs/configuration/request-format#backend-templates) for the exact bodies.

```json
{
  "lat": 48.135124,
  "lon": 11.581981,
  "acc": 12,
  "alt": 519,
  "vel": 0,
  "batt": 85,
  "bs": 2,
  "tst": 1704067200,
  "bear": 180.5
}
```

### GET

Fields are sent as URL query parameters instead of a JSON body. No `Content-Type` header is set. Authentication headers are still included if configured.

```text {title="Request"}
GET https://your-server.com:5055/?id=colota&lat=48.135124&lon=11.581981&accuracy=12&altitude=519&speed=0&batt=85&charge=2&timestamp=1704067200&bearing=180.5
```

Values are URL-encoded. If the endpoint URL already contains query parameters, additional parameters are appended with `&`.

All field names are [customizable](/docs/configuration/request-format).

### Field types

| Field  | Type    | Unit                                       | Always present                        |
| ------ | ------- | ------------------------------------------ | ------------------------------------- |
| `lat`  | Double  | Degrees                                    | Yes                                   |
| `lon`  | Double  | Degrees                                    | Yes                                   |
| `acc`  | Integer | Meters (rounded)                           | Yes                                   |
| `alt`  | Integer | Meters (rounded)                           | No - only if device has altitude data |
| `vel`  | Double  | m/s (1 decimal)                            | No - only if device has speed data    |
| `batt` | Integer | Percent (0–100)                            | Yes                                   |
| `bs`   | Integer | 0=unknown, 1=unplugged, 2=charging, 3=full | Yes                                   |
| `tst`  | Long    | Unix seconds (not milliseconds)            | Yes                                   |
| `bear` | Double  | Degrees (0–360)                            | No - only if device has bearing data  |

**Important:** `alt`, `vel`, and `bear` are conditionally included. Your server should not reject payloads missing these fields.

### Anchor points

When exiting a [pause zone](/docs/guides/geofencing#anchor-points), Colota sends a synthetic location at the geofence center if its radius is 1 km or less. These payloads look like regular locations but have specific characteristics:

- `lat`/`lon` are the geofence center coordinates (not the actual GPS position)
- `acc` is 0, so the point passes any downstream quality filter and is recognisable as synthetic
- `tst` is set to 1 second before the first real GPS fix after leaving the zone
- `alt`, `vel`, and `bear` are not included
- `batt` and `bs` reflect the current battery state

A zone [heartbeat](/docs/guides/geofencing) produces the same kind of synthetic point while you are still inside the zone: the zone centre, `acc` 0, timestamped when the heartbeat fired. Filter on both if you want to tell app-generated points from real fixes.

### Geofences

With **Send current geofences** on, every point carries `inregions`, the key OwnTracks uses: the names of the enabled geofences the point is in, pausing or not.

```json
{
  "lat": 48.1351,
  "lon": 11.582,
  "acc": 12,
  "tst": 1704067200,
  "inregions": ["Home"]
}
```

- The field is left out while the point is in no geofence
- It keeps its name whatever the field mapping says
- In an Overland batch it sits in each feature's `properties`
- A geofence counts as left once two fixes in a row lie further out than its radius plus their accuracy, so the first point outside still names it. The points that end a pause in it leave the name out
- Anchor and heartbeat points name the geofences whose radius holds the zone centre
- Turning the switch on, or creating a zone where you stand, names the zone from the next point on

### Enter and leave events

With **Send enter and leave events** on, Colota sends an event each time the device enters or leaves an enabled geofence. Events go out at once whatever the sync interval, after the points queued before them.

A field-mapped POST sends each event as its own request in the OwnTracks transition format. It carries the fields of the fix the event happened at, custom fields included, and adds the event keys:

```json
{
  "_type": "transition",
  "lat": 48.1351,
  "lon": 11.582,
  "acc": 12,
  "tst": 1704067200,
  "event": "leave",
  "desc": "Home",
  "t": "c",
  "wtst": 1700000000
}
```

| Key     | Value                                          |
| ------- | ---------------------------------------------- |
| `event` | `enter` or `leave`                             |
| `desc`  | The geofence name                              |
| `t`     | `c`, a circular region                         |
| `wtst`  | When the geofence was created, in Unix seconds |

An Overland batch sends the events after the points, in a request of their own: `locations` is empty and `transitions` holds the events, oldest first.

```json
{
  "locations": [],
  "transitions": [
    {
      "type": "Feature",
      "geometry": { "type": "Point", "coordinates": [11.582, 48.1351] },
      "properties": {
        "event": "leave",
        "geofence": "Home",
        "timestamp": "2024-01-01T00:00:00Z",
        "horizontal_accuracy": 12
      }
    }
  ]
}
```

- An enter is the first fix inside the radius
- A leave takes two fixes in a row further out than the radius plus their accuracy and is dated by the first
- Turning the switch on, or creating a zone where you stand, sends no enter for the zone you are already in
- A server that ignores `_type` stores an event as a point, at the time and place of the point it repeats
- Turning the switch off drops the events still waiting, and so does **Delete queued locations** in Data management

### Custom fields

Custom static fields (configured in Request format) are added to the payload first, then location fields are added. If a custom field has the same name as a location field, the location field overwrites it.

Custom field values are always sent as strings.

## Batch sync behavior

In the default field-mapped format Colota sends **one location per HTTP request**. During batch sync up to 10 requests are sent concurrently.

The Overland format, and Dawarich in batch mode, instead send **an array of locations in a single request**. Batch size is configurable (1 to 500, default 50) and one cycle sends as many batches as the queue needs, one after the other.

Your server should handle multiple simultaneous POST requests. If it rate limits, a 429 stops the sync pass and Colota waits as long as the `Retry-After` header asks (60 seconds without one, at most 15 minutes) before it sends again.

## Testing with curl

**POST (default):**

```bash
curl -X POST https://your-server.com/api/location \
  -H "Content-Type: application/json; charset=UTF-8" \
  -H "Accept: application/json" \
  -d '{"lat":48.135,"lon":11.582,"acc":12,"vel":0,"batt":85,"bs":2,"tst":1704067200}'
```

**GET (e.g., Traccar):**

```bash
curl "https://your-server.com:5055/?id=colota&lat=48.135&lon=11.582&accuracy=12&speed=0&batt=85&timestamp=1704067200"
```

**With Basic Auth:**

```bash
curl -X POST https://your-server.com/api/location \
  -H "Content-Type: application/json; charset=UTF-8" \
  -H "Authorization: Basic dXNlcjpwYXNz" \
  -d '{"lat":48.135,"lon":11.582,"acc":12,"vel":0,"batt":85,"bs":2,"tst":1704067200}'
```

## Response

**Success:**

```text {title="Response"}
Status: 200–299
Body: Any (ignored by Colota)
```

Your server only needs to return a 2xx status code. The response body is not read. Colota doesn't follow redirects and treats them as a failed upload, so enter the final address. A server that stores a point and then redirects gets that point again.

## Error handling

| Outcome | Behavior |
| --- | --- |
| **429 Too Many Requests** | The sync pass stops and nothing is sent until the `Retry-After` wait is over (60 seconds without the header, at most 15 minutes). The points stay queued in their place |
| **502, 503, 504 or a network error** | The point stays queued in its place. The pass stops when a group of 10 points got nothing through (10s connection, 10s read timeout) |
| **Other 5xx or a redirect (3xx)** | The point stays queued and moves behind the others. The pass stops when a group of 10 points got nothing through |
| **Other 4xx** | The point stays queued and moves behind the others |

Failed points are retried indefinitely and stay in the queue until they succeed. With a batch API (Overland, Dawarich batch) a rejected batch is split to find the point the server refuses, while a 429, a 5xx, a redirect or a network error stops the pass instead.

Clearing the queue in **Settings › Data management** deletes those locations outright, not just their place in the queue, so anything not yet sent is lost.

## Retry strategy

When consecutive sync attempts fail, Colota uses exponential backoff:

```text {title="Retry schedule"}
Attempt 1: Immediate
Attempt 2: +30s delay
Attempt 3: +60s delay (1 minute)
Attempt 4: +300s delay (5 minutes)
Attempt 5+: +900s delay (15 minutes)
```

A new connection ends the wait and starts the schedule again.

Failed items stay in the queue indefinitely until they succeed. The queue can be cleared manually in Settings › Data management if needed.

## Network requirements

- **HTTPS required** for all public endpoints
- **HTTP allowed** for private/local addresses - enforced via DNS resolution at both sync time and Test connection
- Non-standard ports are supported (e.g., `https://my-server.com:8443/api`)
- Self-signed certificates are supported - see [Connection](/docs/configuration/connection#endpoint-url) for setup instructions

## Connectivity check

Colota checks Android's network connectivity manager before attempting sync. This check is cached for 5 seconds. When offline, locations are queued locally and synced automatically when the network returns.
