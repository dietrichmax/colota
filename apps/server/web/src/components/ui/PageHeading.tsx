/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode, Ref } from "react"
import "./PageHeading.css"

type Props = { title: string; subtitle?: ReactNode; ref?: Ref<HTMLHeadingElement> }

export function PageHeading({ title, subtitle, ref }: Props) {
  return (
    <div>
      <h1 ref={ref} tabIndex={ref ? -1 : undefined}>
        {title}
      </h1>
      {subtitle && <p className="subtitle">{subtitle}</p>}
    </div>
  )
}
