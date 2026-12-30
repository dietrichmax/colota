---
title: "Local development setup"
description: "Prerequisites, running the app and docs, tests and conventions"
---

## Prerequisites

- **Node.js** 26 (see `.nvmrc` in the repo root)
- **npm** ≥ 9 (ships with Node.js)
- **Java Development Kit** (JDK) 17
- **Android SDK** (API level 36)
  - Build Tools 36.0.0
  - Android SDK Platform 36
- **Android Studio** (recommended for emulator and SDK management)

## Clone and install

```bash
git clone https://github.com/dietrichmax/colota.git
cd colota
npm ci
```

This installs dependencies for all workspace packages (`apps/mobile`, `apps/docs`, `packages/shared`).

## Build the shared package

The shared package must be compiled before other packages can use it:

```bash
npm run build -w @colota/shared
```

This runs `tsc` and outputs compiled JavaScript to `packages/shared/dist/`.

## Run the mobile app

### Start Metro bundler

```bash
cd apps/mobile
npx react-native start
```

### Build and run on Android

In a separate terminal:

```bash
cd apps/mobile
npx react-native run-android
```

Or open `apps/mobile/android/` in Android Studio and run from there.

### Build flavors

The app has two product flavors:

| Flavor | Description         | Location Provider                                       |
| ------ | ------------------- | ------------------------------------------------------- |
| `gms`  | Google Play variant | FusedLocationProviderClient (Google Play Services)      |
| `foss` | F-Droid variant     | Native LocationManager (fused on Android 12+, else GPS) |

Build commands:

```bash
npm run android:debug          # GMS debug (default)
npm run android:debug:foss     # FOSS debug
npm run android:release        # GMS release
npm run android:release:foss   # FOSS release
npm run android:release:all    # Both release APKs
```

### Environment variables

The app reads build configuration from `apps/mobile/android/app/build.gradle`. Key settings:

| Property            | Default      | Description                |
| ------------------- | ------------ | -------------------------- |
| `applicationId`     | `com.Colota` | Android package identifier |
| `minSdkVersion`     | 26           | Minimum Android 8.0        |
| `targetSdkVersion`  | 36           | Target Android 16          |
| `compileSdkVersion` | 36           | Compile against Android 16 |

## Run the docs site

```bash
cd apps/docs
npm start
```

This downloads the pinned Hugo into `apps/docs/.bin` on first run and starts a local server at `http://localhost:1313` that reloads on every change. The site needs no npm packages. Search needs the built index, so preview it with `npm run preview` (`http://localhost:1414`).

To build for production:

```bash
cd apps/docs
npm run build
```

## Project structure

```text {title="Repository"}
colota/
├── apps/
│   ├── mobile/
│   │   ├── android/                 # Android native project
│   │   │   └── app/src/
│   │   │       ├── main/java/com/colota/
│   │   │       │   ├── bridge/      # React Native bridge
│   │   │       │   ├── service/     # Foreground service, config & notifications
│   │   │       │   ├── data/        # SQLite & geofencing
│   │   │       │   ├── sync/        # Network sync & payloads
│   │   │       │   ├── colotaserver/ # Colota Server: keys, blocks, sync & sharing
│   │   │       │   ├── export/      # Auto-export worker, scheduler & converters
│   │   │       │   ├── backup/      # Encrypted backup builder, restorer & crypto
│   │   │       │   ├── util/        # Helpers & encryption
│   │   │       │   └── location/    # LocationProvider interface
│   │   │       ├── gms/java/com/colota/location/   # GMS implementation
│   │   │       └── foss/java/com/colota/location/  # Native implementation
│   │   ├── src/
│   │   │   ├── screens/             # 23 app screens
│   │   │   ├── components/          # UI and feature components
│   │   │   ├── hooks/               # Custom React hooks
│   │   │   ├── services/            # Native bridge services
│   │   │   ├── contexts/            # React Context providers
│   │   │   ├── utils/               # Logger, validation, converters
│   │   │   ├── styles/              # Re-exports from @colota/shared
│   │   │   └── types/               # TypeScript type definitions
│   │   └── App.tsx                  # Entry point with navigation
│   └── docs/
│       ├── docs/                    # Markdown documentation
│       ├── content/                 # Landing page, releases, privacy policy
│       ├── layouts/                 # Hugo templates
│       ├── assets/                  # CSS, scripts and the icon sprite
│       ├── data/sidebar.yaml        # Docs sidebar order
│       └── hugo.toml                # Site configuration
├── packages/
│   └── shared/
│       └── src/
│           ├── colors.ts            # Theme color definitions
│           ├── typography.ts        # Font family and sizes
│           ├── radius.ts            # Corner radius scale
│           ├── space.ts             # Spacing grid
│           ├── size.ts              # Control and icon sizes
│           ├── setupSchema.ts       # colota://setup values and encoding
│           └── index.ts             # Barrel exports
└── screenshots/
    ├── capture.yaml                 # Maestro flow that captures every screenshot
    ├── capture-screenshots.mjs      # Runs the capture, then the store render
    ├── demo-track.gpx               # Demo history for the capture
    ├── render-store-screenshots.mjs # Frames the store images into Fastlane
    └── store.json                   # Store screenshot order and captions
```

## Running tests

### JavaScript tests

Run the React Native test suite (Jest):

```bash
npm test -w @colota/mobile
```

### Kotlin unit tests

Run native Android unit tests for both build flavors:

```bash
cd apps/mobile/android
./gradlew testGmsDebugUnitTest testFossDebugUnitTest
```

Test files are located in `apps/mobile/android/app/src/test/java/com/Colota/`. The tests cover:

- **SyncManager** - Instant/periodic sync modes, retry logic, Wi-Fi only gating, backoff
- **NetworkManager** - Query string building, URL variable substitution
- **UrlSafety** - HTTPS-for-public enforcement, private/CGNAT host detection
- **AppLogger** - Masking of sensitive header values, URL credentials, URL query values and token-like URL path segments
- **DatabaseHelper** - Data model, cutoff calculations, batch operations
- **SecureStorageHelper** - Basic Auth, Bearer token, custom headers, JSON parsing
- **DeviceInfoHelper** - Battery threshold logic, status code mapping, percentage calculation
- **NotificationHelper** - Status text generation, header time, deduplication
- **LocationForegroundService** - Battery shutdown, accuracy filtering, zone state machine
- **ServiceConfig** - Database/Intent/ReadableMap parsing, defaults, round-trips
- **PayloadBuilder** - Payload construction (field-mapped, Overland, Traccar) and field map parsing
- **GeofenceHelper** - Haversine distance calculations and radius checks
- **TimedCache** - TTL cache logic

### Linting and type checking

```bash
npm run lint -w @colota/mobile        # ESLint
npx -w @colota/mobile tsc --noEmit    # TypeScript type check
```

## Code conventions

- TypeScript and React Native for the UI layer, Kotlin for the native modules
- Follow the patterns the surrounding code already uses
- Use `logger` from `src/utils/logger` instead of `console.log`, and `AppLogger` from `com.Colota.util.AppLogger` instead of `android.util.Log`
- Cover every changed function, hook and component with a test
- Run both flavors' unit tests and both debug builds when a change touches native code

## Common tasks

### Adding a new screen

1. Create the screen component in `apps/mobile/src/screens/`
2. Add the route to the navigator stack in `apps/mobile/App.tsx`
3. Import and use hooks from `src/hooks/` for tracking state and theme

### Modifying native modules

1. Edit the Kotlin file in `apps/mobile/android/app/src/main/java/com/colota/<subpackage>/`
2. If adding a new method to `LocationServiceModule` (`bridge/`), expose it via `@ReactMethod`
3. Add the corresponding TypeScript method in `apps/mobile/src/services/NativeLocationService.ts`
4. Rebuild the Android app (`npx react-native run-android`)

### Updating theme colors

1. Edit `packages/shared/src/colors.ts`
2. Run `npm run build` in `packages/shared/`
3. Both the mobile app and docs site will pick up the changes

### Screenshots

Screenshots live in `apps/docs/static/img/screenshots/` and are used by the docs, the README and the store listing. Recapture them all on the `colota_a14` emulator with demo data (needs [Maestro](https://maestro.mobile.dev) and release signing):

```bash
npm run capture:screenshots
```

It walks the screens in `screenshots/capture.yaml` and renders the store images into Fastlane. Store captions are in `screenshots/store.json`; after changing only captions, run `npm run render:store-screenshots`. To add a screenshot, add a `takeScreenshot` step to the flow and reference the file from its guide.

### Adding documentation

1. Create a Markdown file in `apps/docs/docs/` with a `title` and a `description` in its front matter
2. Add the page to `apps/docs/data/sidebar.yaml`
3. Preview with `npm start` in `apps/docs/`
