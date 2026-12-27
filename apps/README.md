# Colota apps

The parts of Colota in this repository, one folder each. The [main README](../README.md) introduces the project.

| Folder | What it is | Built with | Start here |
| --- | --- | --- | --- |
| [`mobile`](mobile) | The Android app that records your location, works offline and syncs to a server of your choice | React Native and Kotlin | [Install](https://colota.app/install) · [Local setup](https://colota.app/docs/development/local-setup) |
| [`server`](server) | Colota Server, which keeps the app's history end-to-end encrypted and shows it in the browser. Not released yet | Node.js and PostgreSQL | [README](server/README.md) |
| [`forwarder`](forwarder) | Sends each location update from the app or OwnTracks to several backends at once | Node.js | [README](forwarder/README.md) · [Setup](https://colota.app/docs/integrations/forwarder) |
| [`docs`](docs) | The website and documentation at [colota.app](https://colota.app) | Hugo | [README](docs/README.md) |

The app works without any of the others. The server and the forwarder are optional, run in Docker and don't need each other.

`mobile` and `docs` are npm workspaces of the repository root. `server` and `forwarder` have their own lockfile and `node_modules`, so run `npm ci` inside their folder. All but `forwarder` use the code in [`packages/shared`](../packages/shared).
