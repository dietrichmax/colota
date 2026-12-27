import React from "react"
import { render } from "@testing-library/react-native"
import { CompassNeedle } from "../CompassNeedle"

it("turns against the map's bearing, so it keeps pointing north, and flattens with the tilt", () => {
  const tree = render(<CompassNeedle heading={90} pitch={60} color="#0B7D73" />).toJSON() as any

  expect(tree.props.style.transform[0].scaleY).toBeCloseTo(0.5)
  expect(tree.children[0].props.style.transform).toEqual([{ rotate: "-90deg" }])
})
