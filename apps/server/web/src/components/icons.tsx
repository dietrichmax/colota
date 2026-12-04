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

export const LockIcon = () => (
  <svg {...stroke} width={20} height={20} strokeWidth={2}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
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
