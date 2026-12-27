---
title: "OwnTracks"
description: "Setup and the OwnTracks HTTP format"
metaTitle: "Send Android location to OwnTracks Recorder"
metaDescription: "Send your location from Android to an OwnTracks Recorder over HTTP with Colota. Endpoint, login and payload format."
---

[OwnTracks](https://owntracks.org/) is an open-source location tracking platform.

## Setup

1. **Install OwnTracks Recorder** - follow the [OwnTracks documentation](https://owntracks.org/booklet/)
2. **Fill in the card**. Username and password are only for a Recorder behind HTTP Basic Auth:

{{< setup-card "owntracks" "password, if you entered one" >}}

### Set it up by hand

1. Go to **Settings › Connection › Request format** and select the **OwnTracks** template
2. Set the endpoint in **Settings › Connection**, e.g. `https://owntracks.yourdomain.com/pub`
3. If your Recorder uses HTTP Basic Auth, configure it in **Settings › Connection › Authentication**

## Payload format

The OwnTracks template auto-configures the following payload:

```json
{
  "_type": "location",
  "tid": "AA",
  "lat": 51.495065,
  "lon": -0.043945,
  "acc": 12,
  "alt": 519,
  "vel": 0,
  "batt": 85,
  "bs": 2,
  "tst": 1704067200,
  "cog": 180.5
}
```

The template adds `_type: "location"` and `tid: "AA"` (tracker ID) automatically. You can customize the tracker ID in the custom fields settings.
