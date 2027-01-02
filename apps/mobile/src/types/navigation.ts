import type { ApiTemplateName, BluetoothDeviceInfo } from "./global"
import type { ImportApp } from "../utils/importApps"
/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { NativeStackScreenProps } from "@react-navigation/native-stack"
import type { LocationCoords, Trip } from "./global"

export type RootStackParamList = {
  Dashboard: undefined
  Settings: undefined
  Connection: undefined
  "Tracking & Sync": undefined
  Appearance: undefined
  Language: undefined
  "Request Format": { template?: ApiTemplateName } | undefined
  "Backend Template": { selected: ApiTemplateName }
  "Auth Settings": undefined
  "mTLS Settings": undefined
  Geofences: undefined
  "Geofence Editor": { geofenceId?: number; lat?: number; lon?: number } | undefined
  "Place Zone": { geofenceId?: number; name: string; radius: number; lat?: number; lon?: number }
  "Place Editor":
    { placeId: string } | { latitude: number; longitude: number; name?: string; radius?: number; minRadius?: number }
  "Location History": { initialDate?: number; pointId?: number } | undefined
  Points: { date: number; locations: LocationCoords[] }
  "Location Summary": undefined
  "Export & Import": { importUri?: string } | undefined
  "Import Apps": undefined
  "Import App": { app: ImportApp }
  "Auto-Export": undefined
  "Data Management": undefined
  "Tracking Profiles": undefined
  "Profile Editor": { profileId?: number; bluetoothDevice?: BluetoothDeviceInfo } | undefined
  "Bluetooth Device": { selected?: BluetoothDeviceInfo } | undefined
  "About Colota": undefined
  "Setup Import": undefined
  "Colota Server": { server?: string; code?: string } | undefined
  "Unlock Browser": { id?: string; key?: string } | undefined
  "Share Setup": undefined
  "Trip Detail": { trip: Trip; trips: Trip[] }
  "Offline Maps": undefined
  Logging: undefined
  "Log Preview": undefined
  "Backup & Restore": undefined
}

export type RootStackRoute = keyof RootStackParamList

export type RootScreenProps<Route extends RootStackRoute> = NativeStackScreenProps<RootStackParamList, Route>

declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
