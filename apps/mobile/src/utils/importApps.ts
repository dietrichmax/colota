/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { Activity, FileArchive, MapPin } from "lucide-react-native"
import type { LucideIcon } from "lucide-react-native"
import type { TranslationKey } from "../i18n/options"

export type ImportApp = "google_timeline" | "dawarich" | "geopulse" | "reitti"

/** An app whose export Colota reads, with the steps that get the file onto this phone. */
export interface ImportAppGuide {
  /** A product name, never translated. */
  label: string
  icon: LucideIcon
  fileKey: TranslationKey
  stepKeys: TranslationKey[]
  noteKey?: TranslationKey
}

export const IMPORT_APPS: Record<ImportApp, ImportAppGuide> = {
  google_timeline: {
    label: "Google Timeline",
    icon: MapPin,
    fileKey: "importApp.google_timeline.file",
    stepKeys: ["importApp.google_timeline.step1", "importApp.google_timeline.step2", "importApp.chooseStep"],
    noteKey: "importApp.google_timeline.note"
  },
  dawarich: {
    label: "Dawarich",
    icon: FileArchive,
    fileKey: "importApp.dawarich.file",
    stepKeys: ["importApp.dawarich.step1", "importApp.dawarich.step2", "importApp.chooseZipStep"]
  },
  geopulse: {
    label: "GeoPulse",
    icon: FileArchive,
    fileKey: "importApp.geopulse.file",
    stepKeys: ["importApp.geopulse.step1", "importApp.geopulse.step2", "importApp.chooseZipStep"]
  },
  reitti: {
    label: "Reitti",
    icon: Activity,
    fileKey: "importApp.reitti.file",
    stepKeys: ["importApp.reitti.step1", "importApp.reitti.step2", "importApp.chooseStep"]
  }
}

/** The apps in the order the list shows them. */
export const IMPORT_APP_ORDER = Object.keys(IMPORT_APPS) as ImportApp[]

/** The sub on the Export & import row that opens the list: the apps it holds. */
export function importAppsSub(): string {
  return IMPORT_APP_ORDER.map((id) => IMPORT_APPS[id].label).join(", ")
}
