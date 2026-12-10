---
title: "Reitti"
description: "Setup and payload format"
---

[Reitti](https://github.com/dedicatedcode/reitti) is a self-hosted location tracking service.

## Setup

1. **Install Reitti** - follow the [Reitti documentation](https://www.dedicatedcode.com/projects/reitti/)
2. **Configure Colota**:
   - Go to **Settings > Connection > Request format**
   - Select the **Reitti** template
   - Set your endpoint URL, e.g. `https://reitti.yourdomain.com/api/location`

## Payload Format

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

## Import Your History

To bring your history from Reitti onto the phone, export it as GPX and import the file. See [Getting a Reitti export](../guides/data-import.md#getting-a-reitti-export).
