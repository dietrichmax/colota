---
title: "Reitti"
description: "Setup and payload format"
metaTitle: "Send Android location to Reitti"
metaDescription: "Set up Colota as the Android tracker for Reitti. API token, endpoint and payload format."
---

[Reitti](https://github.com/dedicatedcode/reitti) is a self-hosted location tracking service.

## Setup

1. **Install Reitti** - follow the [Reitti documentation](https://www.dedicatedcode.com/projects/reitti/)
2. **Get your API token** from Reitti under **Settings › Integrations**
3. **Fill in the card**:

{{< setup-card "reitti" "API token" >}}

### Set it up by hand

1. Go to **Settings › Connection › Request format** and select the **Reitti** template
2. Set the endpoint in **Settings › Connection**:
   ```text {title="Endpoint"}
   https://reitti.yourdomain.com/api/v1/ingest/owntracks?token=YOUR_API_TOKEN
   ```

## Payload format

The Reitti template auto-configures the following payload:

```json
{
  "_type": "location",
  "lat": 51.495065,
  "lon": -0.043945,
  "acc": 12,
  "alt": 519,
  "vel": 0,
  "batt": 85,
  "bs": 2,
  "tst": 1704067200,
  "bear": 180.5
}
```

Reitti uses standard field names including `bear` for bearing.

## Import your history

To bring your history from Reitti onto the phone, export it as GPX and import the file. See [Getting a Reitti export](../guides/data-import.md#getting-a-reitti-export).
