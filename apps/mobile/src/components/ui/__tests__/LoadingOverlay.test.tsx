import React from "react"
import { render } from "@testing-library/react-native"
import { Modal, StyleSheet, View } from "react-native"
import { darkColors } from "@colota/shared"

jest.mock("../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").darkColors, isDark: true })
}))

import { LoadingOverlay } from "../LoadingOverlay"

describe("LoadingOverlay", () => {
  it("renders nothing until it is asked to", () => {
    const { queryByText, UNSAFE_queryAllByType } = render(<LoadingOverlay visible={false} title="Importing" />)

    expect(queryByText("Importing")).toBeNull()
    expect(UNSAFE_queryAllByType(Modal)).toHaveLength(0)
  })

  it("covers the header too, which an overlay inside the screen cannot", () => {
    // Import and export run for minutes. Drawn as an absolute View it stopped at the screen's own
    // tree, leaving the stack's back arrow live and the job navigable out from under.
    const { getByText, UNSAFE_getByType } = render(
      <LoadingOverlay visible title="Importing" message="1,204 of 8,000" />
    )

    expect(UNSAFE_getByType(Modal).props.transparent).toBe(true)
    expect(getByText("Importing")).toBeTruthy()
    expect(getByText("1,204 of 8,000")).toBeTruthy()
  })

  it("paints its card on the raised surface, since the page's card fill barely parts from the scrim in dark", () => {
    const { UNSAFE_getAllByType } = render(<LoadingOverlay visible title="Importing" />)
    const fills = UNSAFE_getAllByType(View).map((v) => StyleSheet.flatten(v.props.style)?.backgroundColor)

    expect(fills).toContain(darkColors.surfaceRaised)
    expect(fills).not.toContain(darkColors.card)
  })
})
