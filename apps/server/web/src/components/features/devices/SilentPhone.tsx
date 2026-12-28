/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Device } from "../../../api/devices.ts"
import { ago } from "../../../utils/dates.ts"
import { routeHash } from "../../../utils/route.ts"
import { ChevronRightIcon, WarningIcon } from "../../ui/icons.tsx"
import "./SilentPhone.css"

/** Says that the phone is silent, so its points can be missing here, and leads to it in Settings. */
export function SilentPhone({ phone }: { phone: Device }) {
  return (
    <a className="silent-phone pressable" href={routeHash({ page: "settings", tab: "phones" })}>
      <WarningIcon size={24} />
      <span className="silent-phone-text">
        <span className="silent-phone-title">No recent report from {phone.name}</span>
        <span>
          <span className="silent-phone-sentence">Last contact {ago(phone.lastUsedAt!)}.</span>{" "}
          <span className="silent-phone-sentence">Open Colota on it.</span>
        </span>
      </span>
      <ChevronRightIcon />
    </a>
  )
}
