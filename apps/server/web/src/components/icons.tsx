/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
  viewBox: "0 0 24 24"
} as const

export const CheckIcon = () => (
  <svg {...stroke} width={16} height={16} strokeWidth={3}>
    <path d="M5 12l5 5 9-10" />
  </svg>
)

export const WarningIcon = () => (
  <svg {...stroke} width={16} height={16} strokeWidth={2.5}>
    <path d="M12 3 2 21h20L12 3z" />
    <path d="M12 10v4M12 17.5v.01" />
  </svg>
)

export const RefreshIcon = () => (
  <svg {...stroke} width={16} height={16} strokeWidth={2.5}>
    <path d="M4 12a8 8 0 1 0 2.34-5.66L4 9" />
    <path d="M4 4v5h5" />
  </svg>
)

export const LockIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <rect x="4" y="10" width="16" height="11" rx="3" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14.5v2" />
  </svg>
)

export const ChevronLeftIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <path d="M15 6l-6 6 6 6" />
  </svg>
)

export const ChevronRightIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <path d="M9 6l6 6-6 6" />
  </svg>
)

export const ChevronDownIcon = () => (
  <svg {...stroke} width={18} height={18} strokeWidth={2}>
    <path d="M6 9l6 6 6-6" />
  </svg>
)

export const CalendarIcon = () => (
  <svg {...stroke} width={18} height={18} strokeWidth={2}>
    <rect x="4" y="5" width="16" height="15" rx="2" />
    <path d="M4 10h16M9 3v4M15 3v4" />
  </svg>
)

export const PlusIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <path d="M12 5v14M5 12h14" />
  </svg>
)

export const MinusIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <path d="M5 12h14" />
  </svg>
)

export const HistoryIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <path d="M16.14 18.13A8 8 0 1 1 17.55 7.41" />
    <circle cx="18.99" cy="11.58" r="2" fill="currentColor" stroke="none" />
  </svg>
)

export const SignOutIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <path d="M10 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4" />
    <path d="M16.5 8.5 20 12l-3.5 3.5M20 12h-9" />
  </svg>
)

export const InfoIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 16v-4M12 8h.01" />
  </svg>
)

export const PhoneIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <rect x="7" y="3" width="10" height="18" rx="2" />
    <path d="M11 18h2" />
  </svg>
)

export const BrowserIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <rect x="3" y="4" width="18" height="14" rx="2" />
    <path d="M8 21h8M12 18v3" />
  </svg>
)

export const UserIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <circle cx="12" cy="8" r="3.5" />
    <path d="M5.5 20a6.5 6.5 0 0 1 13 0" />
  </svg>
)

export const EyeIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <path d="M2.5 12.5a11 11 0 0 1 19 0a11 11 0 0 1-19 0" />
    <circle cx="12" cy="12.5" r="2.5" fill="currentColor" stroke="none" />
  </svg>
)

export const SettingsIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="17" r="2" />
  </svg>
)

export const FullScreenIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <path d="M3.5 8.5V5a1.5 1.5 0 0 1 1.5-1.5h3.5M15.5 3.5H19a1.5 1.5 0 0 1 1.5 1.5v3.5M20.5 15.5V19a1.5 1.5 0 0 1-1.5 1.5h-3.5M8.5 20.5H5a1.5 1.5 0 0 1-1.5-1.5v-3.5" />
  </svg>
)

export const UploadIcon = () => (
  <svg {...stroke} width={16} height={16} strokeWidth={2.5}>
    <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" />
  </svg>
)

export const ExitFullScreenIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <path d="M9.5 3.5V8a1.5 1.5 0 0 1-1.5 1.5H3.5M20.5 9.5H16a1.5 1.5 0 0 1-1.5-1.5V3.5M14.5 20.5V16a1.5 1.5 0 0 1 1.5-1.5h4.5M3.5 14.5H8a1.5 1.5 0 0 1 1.5 1.5v4.5" />
  </svg>
)

export const MoreIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" width={20} height={20} fill="currentColor">
    <circle cx="12" cy="5.5" r="1.75" />
    <circle cx="12" cy="12" r="1.75" />
    <circle cx="12" cy="18.5" r="1.75" />
  </svg>
)

export const TrashIcon = () => (
  <svg {...stroke} width={16} height={16} strokeWidth={2.5}>
    <path d="M4 6.5h16M9.5 6.5V4.5h5v2M6 6.5l1 12.5A1.5 1.5 0 0 0 8.5 20.5h7a1.5 1.5 0 0 0 1.5-1.5L18 6.5M10 10.5v6M14 10.5v6" />
  </svg>
)

export const RouteIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <circle cx="6" cy="18" r="2" />
    <circle cx="18" cy="6" r="2" />
    <path d="M8 18h5a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h5" />
  </svg>
)

export const DownloadIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
  </svg>
)

export const CloudIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 11a3.5 3.5 0 0 0 1 7z" />
  </svg>
)
