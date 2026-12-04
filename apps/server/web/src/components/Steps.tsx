/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { CheckIcon } from "./icons.tsx"
import "./Steps.css"

export function Steps({ label, steps, current }: { label: string; steps: string[]; current: number }) {
  return (
    <ol className="steps" aria-label={label}>
      {steps.map((step, i) => (
        <li
          key={step}
          className={i < current ? "step done" : i === current ? "step current" : "step"}
          aria-current={i === current ? "step" : undefined}
        >
          <span className="step-mark">{i < current ? <CheckIcon /> : i + 1}</span>
          {step}
          {i < current && <span className="visually-hidden"> (done)</span>}
        </li>
      ))}
    </ol>
  )
}
