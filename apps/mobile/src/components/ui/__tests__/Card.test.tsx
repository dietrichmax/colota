import React from "react"
import { render } from "@testing-library/react-native"
import { View, Text, StyleSheet } from "react-native"

jest.mock("../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

import { lightColors } from "@colota/shared"
import { space } from "../../../constants"
import { Card } from "../Card"

function surfaceOf(tree: ReturnType<typeof render>) {
  return StyleSheet.flatten(tree.UNSAFE_getByType(View).props.style)
}

describe("Card", () => {
  it("still clips, because a row inside ripples to the card's own bounds", () => {
    const tree = render(
      <Card>
        <Text>Body</Text>
      </Card>
    )

    expect(surfaceOf(tree).overflow).toBe("hidden")
  })

  it("pays its own padding unless rows are told to carry it", () => {
    const padded = render(
      <Card>
        <Text>a</Text>
      </Card>
    )
    expect(surfaceOf(padded).padding).toBe(space.lg)

    const rows = render(
      <Card rows>
        <Text>a</Text>
      </Card>
    )
    expect(surfaceOf(rows).paddingVertical).toBe(0)
  })

  it("paints a fill and no border, so an outline is left to mean state", () => {
    const tree = render(
      <Card>
        <Text>a</Text>
      </Card>
    )
    const style = surfaceOf(tree)

    expect(style.backgroundColor).toBe(lightColors.card)
    expect(style.borderWidth).toBeUndefined()
  })
})
