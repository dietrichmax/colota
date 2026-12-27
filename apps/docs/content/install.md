---
title: "Install Colota"
description: "The Google Play and FOSS builds of Colota and where to get them."
metaTitle: "Install on Android: Google Play, F-Droid or APK"
metaDescription: "Install Colota on Android 8.0 or later from Google Play, F-Droid, IzzyOnDroid or GitHub. The FOSS build needs no Google Play Services."
lede: "Free · Android 8.0+ · No server required"
layout: install
aliases:
  - /download/
  - /docs/getting-started/installation/
firstTrip: { label: "Record your first trip offline", page: /docs/getting-started/quick-start }
builds:
  - name: "With Google Play"
    tag: gms
    text: "Uses Google Play Services for location."
    channels:
      - { label: "Install from Google Play", link: PLAY_STORE_WEB_URL, icon: package }
  - name: "Without Google Play"
    tag: foss
    text: "The FOSS build uses Android's location service."
    channels:
      - { label: "Install from F-Droid", link: FDROID_URL, icon: package }
      - { label: "Install from IzzyOnDroid", link: IZZYONDROID_URL, icon: package }
apk:
  link: GITHUB_RELEASES_URL
  files:
    - { label: "With Google Play", file: "app-gms-release.apk" }
    - { label: "Without Google Play", file: "app-foss-release.apk" }
after:
  - { labelKey: settings.whatsNew, page: /releases, icon: sparkles, sub: "Changes in every release" }
  - { label: "Build from source", page: /docs/getting-started/build-from-source, icon: hammer }
---

> [!NOTE] GrapheneOS
>
> Both builds work on GrapheneOS. The Google Play build requires sandboxed Google Play.
