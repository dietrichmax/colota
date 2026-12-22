---
title: "Choosing a backend"
description: "Which template to pick for each server"
---

Colota sends location data to a server you control. Pick your backend below and fill in the card on its page to get a setup link. To set it up by hand, select its template in **Settings › Connection › Request format**. [Request format](/docs/configuration/request-format#backend-templates) lists what each template sets.

## Available backends

| Backend                                                  | Template to select                         |
| -------------------------------------------------------- | ------------------------------------------ |
| [Dawarich](dawarich.md)                                  | Dawarich                                   |
| [GeoPulse](geopulse.md)                                  | GeoPulse                                   |
| [Home Assistant](home-assistant.md)                      | Custom (the default)                       |
| [Overland](overland.md) - any Overland-compatible server | Overland                                   |
| [OwnTracks](owntracks.md)                                | OwnTracks                                  |
| [PhoneTrack](phonetrack.md)                              | OwnTracks, with PhoneTrack's OwnTracks URL |
| [Reitti](reitti.md)                                      | Reitti                                     |
| [Traccar](traccar.md)                                    | Traccar                                    |
| [Custom backend](custom-backend.md)                      | Custom                                     |

## Several backends at once

Colota sends to one endpoint. The [Forwarder](forwarder.md) receives it and sends each location on to several backends.

## No backend needed

Colota works fully offline without any server. Locations are stored on-device and can be exported as CSV, GeoJSON, GPX, or KML at any time.
