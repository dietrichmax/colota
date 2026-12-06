/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { encode } from "uqr"
import "./QrCode.css"

/** Draws the code as one SVG path, so no markup string is ever parsed. */
/** `margin` is the light border in modules; scanners want 4, and 2 still reads on a screen. */
export function QrCode({ text, label, margin = 4 }: { text: string; label: string; margin?: number }) {
  const { data, size } = encode(text, { border: margin })
  const path = data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ""))).join("")
  return (
    <svg className="qr-code" role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges">
      <rect width={size} height={size} className="qr-code-light" />
      <path d={path} className="qr-code-dark" />
    </svg>
  )
}
