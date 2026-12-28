/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { CheckIcon } from "./icons.tsx"
import "./Steps.css"

/** The steps as words, with a line under the current one, which alone keeps its name on a phone. */
export function Steps({ label, steps, current }: { label: string; steps: string[]; current: number }) {
  return (
    <ol className="steps" aria-label={label}>
      {steps.map((step, i) => (
        <li key={step} className="step" aria-current={i === current ? "step" : undefined}>
          {i < current ? <CheckIcon /> : i + 1}
          <span className="step-name">{step}</span>
          {i < current && <span className="visually-hidden"> (done)</span>}
        </li>
      ))}
    </ol>
  )
}
