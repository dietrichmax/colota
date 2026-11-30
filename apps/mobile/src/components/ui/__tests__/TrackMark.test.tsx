import React from "react"
import { render } from "@testing-library/react-native"
import { TrackMark } from "../TrackMark"

const ACTIVE_STROKE = 2.25

function renderMark() {
  const { UNSAFE_getByType } = render(<TrackMark size={24} color="#0B7D73" strokeWidth={ACTIVE_STROKE} />)
  const { Circle, Path } = require("react-native-svg")
  return { ring: UNSAFE_getByType(Path).props, dot: UNSAFE_getByType(Circle).props }
}

describe("TrackMark", () => {
  it("draws the ring and dot in the given colour and weight", () => {
    const { ring, dot } = renderMark()

    expect(ring.stroke).toBe("#0B7D73")
    expect(ring.strokeWidth).toBe(ACTIVE_STROKE)
    expect(dot.fill).toBe("#0B7D73")
  })

  it("keeps the dot clear of the ring at the active tab's weight", () => {
    const { ring, dot } = renderMark()
    const [startX, startY, , , , , , endX, endY] = ring.d.match(/[\d.]+/g).map(Number)

    for (const [x, y] of [
      [startX, startY],
      [endX, endY]
    ]) {
      const gap = Math.hypot(Number(dot.cx) - x, Number(dot.cy) - y) - Number(dot.r) - ACTIVE_STROKE / 2
      expect(gap).toBeGreaterThan(1)
    }
  })
})
