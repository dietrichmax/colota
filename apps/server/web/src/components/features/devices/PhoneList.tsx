/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Device } from "../../../api.ts"
import { type OpenedStatus, readable } from "../../../history/deviceStatus.ts"
import { phoneStatus } from "./accessText.ts"
import { dotOf, problemLine, problemsOf } from "./statusText.ts"
import { Button } from "../../ui/Button.tsx"
import { PhoneIcon, RefreshIcon } from "../../ui/icons.tsx"
import { PickRow } from "../../ui/PickList.tsx"
import { Row, Rows } from "../../ui/Rows.tsx"

type Props = {
  devices: Device[]
  statuses: Map<string, OpenedStatus> | null
  selected: string | null
  onSelect: (id: string) => void
  onRefresh: () => void
}

export const phoneRowId = (id: string) => `phone-${id}`

/** The paired phones, each with its first problem (while locked only its silence); a pick opens one in `PhoneDetail` beside the list. */
export function PhoneList({ devices, statuses, selected, onSelect, onRefresh }: Props) {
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
      action={
        <Button variant="plain" onClick={onRefresh}>
          <RefreshIcon />
          Refresh
        </Button>
      }
      footer="Lost a phone? Remove it here, so it can't send or read any more. Its history stays."
    >
      <ul className="pick-list">
        {devices.map((device) => {
          const status = readable(statuses?.get(device.id))
          const problem = problemsOf(device, status)[0]
          return (
            <li key={device.id}>
              <button
                id={phoneRowId(device.id)}
                type="button"
                className="pressable pick-row"
                aria-current={device.id === selected || undefined}
                onClick={() => onSelect(device.id)}
              >
                <PickRow
                  icon={<PhoneIcon />}
                  label={device.name}
                  sub={problem ? problemLine(problem, device) : phoneStatus(device)}
                  dot={dotOf(device, status)}
                />
              </button>
            </li>
          )
        })}
      </ul>
    </Rows>
  )
}
