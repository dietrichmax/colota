/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export { lightColors, darkColors, STATE_LAYER_ALPHA } from "./colors"
export type { ThemeColors, ThemeMode } from "./colors"
export { fontFamily, fontSizes } from "./typography"
export { radius } from "./radius"
export type { RadiusName } from "./radius"
export { space } from "./space"
export { size } from "./size"
export {
  MAP_ANIMATION_DURATION_MS,
  MAP_CREDITS,
  MAP_FLY_DURATION_MS,
  MAP_STYLE_URL_DARK,
  MAP_STYLE_URL_LIGHT
} from "./map"
export {
  REPO_URL,
  ISSUES_URL,
  DISCUSSIONS_URL,
  GITHUB_RELEASES_URL,
  SECURITY_REPORT_URL,
  PRIVACY_POLICY_URL,
  RELEASES_URL,
  SUPPORT_URL,
  PLAY_STORE_WEB_URL,
  FDROID_URL,
  IZZYONDROID_URL
} from "./links"
export {
  API_TEMPLATE_NAMES,
  HTTP_METHODS,
  DAWARICH_MODES,
  ACCURACY_MODES,
  SYNC_CONDITIONS,
  AUTH_TYPES,
  PROFILE_CONDITION_TYPES,
  OVERLAND_BATCH_MIN,
  OVERLAND_BATCH_MAX,
  buildSetupLinkFromConfig,
  decodeConfig
} from "./setupSchema"
export type {
  ApiTemplateName,
  HttpMethod,
  DawarichMode,
  AccuracyMode,
  SyncCondition,
  AuthType,
  ProfileConditionType
} from "./setupSchema"
export {
  haversine,
  computeTotalDistance,
  BOUNDARY_ACTION_MERGE,
  BOUNDARY_ACTION_SPLIT,
  DEFAULT_GAP_SECONDS,
  buildBoundaryOverrideMap,
  boundarySplits,
  gapsBetweenTrips,
  segmentTrips,
  splitBlockedReason
} from "./trips"
export type { TripPoint, Trip, BoundaryAction, TripBoundaryOverride, SplitBlocked } from "./trips"
export { bucketProfile, buildSpeedProfile, displaySpeeds } from "./speed"
export { dayEntriesOf, placeAt, placeNumbers } from "./stays"
export type { StaySpan } from "./stays"
export {
  DEFAULT_RADIUS,
  EMPTY_LIST,
  MAX_NAME,
  RADII,
  isName,
  newPlaceTakes,
  placeListOf,
  withPlace,
  withoutPlace
} from "./places"
export type { NamedPlace, PlaceList } from "./places"
