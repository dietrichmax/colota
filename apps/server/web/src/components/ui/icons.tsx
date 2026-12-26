/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createElement } from "react"
import { glyphs } from "./glyphs.ts"

type Props = { size?: number; strokeWidth?: number }

const svgProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true
} as const

// A non-scaling stroke keeps the app's weight at every size, as `absoluteStrokeWidth` does there.
function glyph(name: keyof typeof glyphs, defaultSize: number) {
  const nodes: readonly [string, Record<string, string>][] = glyphs[name]
  return function Glyph({ size = defaultSize, strokeWidth = 1.5 }: Props) {
    return (
      <svg {...svgProps} width={size} height={size} strokeWidth={strokeWidth}>
        {nodes.map(([tag, attrs], index) =>
          createElement(tag, { key: index, ...attrs, vectorEffect: "non-scaling-stroke" })
        )}
      </svg>
    )
  }
}

export const CheckIcon = glyph("check", 16)
export const WarningIcon = glyph("triangle-alert", 16)
export const RefreshIcon = glyph("refresh-cw", 20)
export const RestoreIcon = glyph("rotate-ccw", 16)
export const LockIcon = glyph("lock", 20)
export const PlacesIcon = glyph("map-pin", 24)
export const ChevronLeftIcon = glyph("chevron-left", 20)
export const ChevronRightIcon = glyph("chevron-right", 20)
export const SortIcon = glyph("arrow-up-down", 14)
export const AscendingIcon = glyph("arrow-up", 14)
export const DescendingIcon = glyph("arrow-down", 14)
export const ChevronDownIcon = glyph("chevron-down", 20)
export const CalendarIcon = glyph("calendar", 20)
export const PlusIcon = glyph("plus", 20)
export const MinusIcon = glyph("minus", 20)
export const SignOutIcon = glyph("log-out", 20)
export const InfoIcon = glyph("info", 20)
export const CloseIcon = glyph("x", 20)
export const PhoneIcon = glyph("smartphone", 20)
export const BrowserIcon = glyph("monitor", 20)
export const UserIcon = glyph("user", 20)
export const EyeIcon = glyph("eye", 20)
export const ShareIcon = glyph("share-2", 20)
export const SettingsIcon = glyph("settings", 24)
export const FullScreenIcon = glyph("maximize", 20)
export const ExitFullScreenIcon = glyph("minimize", 20)
export const UploadIcon = glyph("upload", 20)
export const ClockIcon = glyph("clock", 20)
export const TripIcon = glyph("route", 20)
export const PointIcon = glyph("map-pin", 20)
export const MoreIcon = glyph("ellipsis-vertical", 20)
export const TrashIcon = glyph("trash-2", 20)
export const RenameIcon = glyph("pencil", 20)
export const MergeIcon = glyph("merge", 20)
export const UsersIcon = glyph("users", 20)
export const BackupIcon = glyph("archive", 20)
export const StorageIcon = glyph("hard-drive", 20)
export const TransferIcon = glyph("file-up", 20)
export const MapIcon = glyph("map", 20)
export const ImageIcon = glyph("image", 20)
export const LayersIcon = glyph("layers", 20)

/** The app's History mark on Lucide's grid: a track from a solid disc to a ring, the two ends the map draws on a trip. */
export function TrackMark({ size = 24, strokeWidth = 1.5 }: Props) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={strokeWidth}>
      <path
        d="M16 5.07 9.81 3.81 5.21 8.08 3.68 12 6.51 17.49 10.57 20.11 12.72 19.65"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx="16" cy="5.07" r="2" fill="currentColor" stroke="none" />
      <circle cx="16" cy="18.93" r="2.4" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** A compass needle whose north half is filled, since Lucide's points north-east and looks the same from both ends. */
export function NeedleIcon({ size = 20, strokeWidth = 1.5 }: Props) {
  return (
    <svg {...svgProps} width={size} height={size} strokeWidth={strokeWidth}>
      <path d="M12 3 7.5 12h9z" fill="currentColor" vectorEffect="non-scaling-stroke" />
      <path d="M7.5 12 12 21l4.5-9" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
