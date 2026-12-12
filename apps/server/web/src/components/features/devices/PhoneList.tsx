/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Device } from "../../../api.ts"
import { phoneStatus } from "./accessText.ts"
import { PhoneIcon } from "../../ui/icons.tsx"
import { PickRow } from "../../ui/PickList.tsx"
import { Row, Rows } from "../../ui/Rows.tsx"

type Props = { devices: Device[]; selected: string | null; onSelect: (id: string) => void }

export const phoneRowId = (id: string) => `phone-${id}`

/** The paired phones; a pick opens one in `PhoneDetail` beside the list. */
export function PhoneList({ devices, selected, onSelect }: Props) {
  if (devices.length === 0) {
    return (
      <Rows label="Devices" titled>
        <Row label="No phone is paired yet." />
      </Rows>
    )
  }
  return (
    <Rows
      label="Devices"
      titled
      bare
      footer="Lost a phone? Remove it here, so it can't send or read any more. Its history stays."
    >
      <ul className="pick-list">
        {devices.map((device) => (
          <li key={device.id}>
            <button
              id={phoneRowId(device.id)}
              type="button"
              className="pick-row"
              aria-current={device.id === selected || undefined}
              onClick={() => onSelect(device.id)}
            >
              <PickRow icon={<PhoneIcon />} label={device.name} sub={phoneStatus(device)} dot={device.recording} />
            </button>
          </li>
        ))}
      </ul>
    </Rows>
  )
}
