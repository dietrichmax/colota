/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Device } from "../../../api.ts"
import { type OpenedStatus, readable } from "../../../history/deviceStatus.ts"
import { phoneStatus } from "./accessText.ts"
import { problemLine, problemsOf } from "./statusText.ts"
import { PhoneIcon } from "../../ui/icons.tsx"
import { PickRow } from "../../ui/PickList.tsx"
import { Row, Rows } from "../../ui/Rows.tsx"

type Props = {
  devices: Device[]
  statuses: Map<string, OpenedStatus> | null
  selected: string | null
  onSelect: (id: string) => void
}

export const phoneRowId = (id: string) => `phone-${id}`

/** The paired phones, once unlocked each with the first thing that keeps it from tracking; a pick opens one in `PhoneDetail` beside the list. */
export function PhoneList({ devices, statuses, selected, onSelect }: Props) {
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
        {devices.map((device) => {
          const status = readable(statuses?.get(device.id))
          const problem = status ? problemsOf(status)[0] : undefined
          const dot = problem ? "warning" : device.recording ? "success" : undefined
          return (
            <li key={device.id}>
              <button
                id={phoneRowId(device.id)}
                type="button"
                className="pick-row"
                aria-current={device.id === selected || undefined}
                onClick={() => onSelect(device.id)}
              >
                <PickRow
                  icon={<PhoneIcon />}
                  label={device.name}
                  sub={problem ? problemLine(problem, device) : phoneStatus(device)}
                  dot={dot}
                />
              </button>
            </li>
          )
        })}
      </ul>
    </Rows>
  )
}
