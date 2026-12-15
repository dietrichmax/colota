import React from "react"
import { render } from "@testing-library/react-native"
import { StyleSheet } from "react-native"
import { X } from "lucide-react-native"
import { darkColors, lightColors } from "@colota/shared"

let mockDark = true
jest.mock("../../../hooks/useTheme", () => ({
  useTheme: () => {
    const shared = require("@colota/shared")
    return { colors: mockDark ? shared.darkColors : shared.lightColors, isDark: mockDark }
  }
}))

import { Button } from "../Button"
import { DialogShell } from "../DialogShell"
import { IconButton } from "../IconButton"
import { MapDock } from "../MapDock"
import { TextField } from "../TextField"

function Controls() {
  return (
    <>
      <TextField testID="field" accessibilityLabel="Note" value="" onChangeText={jest.fn()} />
      <IconButton testID="disc" icon={X} onPress={jest.fn()} accessibilityLabel="Close" />
      <Button testID="button" title="Save" onPress={jest.fn()} disabled />
    </>
  )
}

function fills(ui: React.ReactElement) {
  const { getByTestId } = render(ui)
  return ["field-box", "disc", "button"]
    .map((id) => getByTestId(id))
    .map((el) => StyleSheet.flatten(el.props.style).backgroundColor)
}

describe("step-back fill", () => {
  beforeEach(() => {
    mockDark = true
  })

  it("steps a field, a disc and a disabled button back to the ground in a dark dock, whose fill is the well tint they would vanish into", () => {
    expect(darkColors.surfaceRaised).toBe(darkColors.well)
    expect(
      fills(
        <MapDock maxHeight={400}>
          <Controls />
        </MapDock>
      )
    ).toEqual(Array(3).fill(darkColors.background))
  })

  it("does the same in a dark dialog", () => {
    expect(
      fills(
        <DialogShell visible onRequestClose={jest.fn()}>
          <Controls />
        </DialogShell>
      )
    ).toEqual(Array(3).fill(darkColors.background))
  })

  it("keeps the well on a dark page, where it already sits one step above the ground", () => {
    expect(fills(<Controls />)).toEqual(Array(3).fill(darkColors.well))
  })

  it("keeps the well in a light dock, because the raised surface there is paper", () => {
    mockDark = false
    expect(
      fills(
        <MapDock maxHeight={400}>
          <Controls />
        </MapDock>
      )
    ).toEqual(Array(3).fill(lightColors.well))
  })
})
