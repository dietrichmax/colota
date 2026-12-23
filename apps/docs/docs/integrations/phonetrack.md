---
title: "PhoneTrack (Nextcloud)"
description: "Session link, logPost URL and payload"
metaTitle: "Android client for Nextcloud PhoneTrack"
metaDescription: "Log your Android location to Nextcloud PhoneTrack with Colota. Session link, logPost URL and payload format."
---

[PhoneTrack](https://apps.nextcloud.com/apps/phonetrack) is a Nextcloud app for tracking mobile devices.

## Setup

1. **Install PhoneTrack** from the Nextcloud app store
2. **Create a session** in PhoneTrack
3. **Copy the OwnTracks link**: Click the sharing icon next to your session to reveal the session links. Replace `yourname` at the end with a name for your phone:
   ```text {title="OwnTracks link"}
   https://nextcloud.yourdomain.com/apps/phonetrack/log/owntracks/SESSION_TOKEN/yourname
   ```
4. **Paste the link into the card**. The card changes it to the logPost URL:

{{< setup-card "phonetrack" "session token" >}}

### Set it up by hand

1. Go to **Settings › Connection › Request format** and select the **PhoneTrack** template
2. In your OwnTracks link, replace `/log/owntracks/` with `/logPost/`
3. Paste the result as the endpoint in **Settings › Connection**:
   ```text {title="Endpoint"}
   https://nextcloud.yourdomain.com/apps/phonetrack/logPost/SESSION_TOKEN/DEVICE_NAME
   ```

> [!NOTE] Your endpoint contains `/log/owntracks/`
>
> PhoneTrack doesn't store speed or bearing from that URL. With the OwnTracks template, first tap **Sync now** in [Data management](/docs/guides/data-management) and wait until nothing is queued, because PhoneTrack rejects those points at the logPost URL. Then set Colota up again with the card and keep your device name. With the PhoneTrack template nothing was stored, and the queued points upload once you have switched.

## Payload format

The PhoneTrack template auto-configures the following payload:

```json
{
  "useragent": "Colota",
  "lat": 51.495065,
  "lon": -0.043945,
  "acc": 12,
  "alt": 519,
  "speed": 0,
  "bat": 85,
  "bs": 2,
  "timestamp": 1704067200,
  "bearing": 180.5
}
```

Speed is in m/s.
