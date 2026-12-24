import React from "react"
import { render, act, fireEvent, within } from "@testing-library/react-native"
import { ScrollView, StyleSheet } from "react-native"
import { lightColors } from "@colota/shared"

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 })
}))

jest.mock("../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

import { AppModal } from "../AppModal"
import { showAlert, showConfirm, showPrompt } from "../../../services/modalService"

describe("AppModal", () => {
  it("announces every choice as a button", async () => {
    // The buttons were bare Pressables, so TalkBack read the words and said nothing about them
    // being pressable. AppModal is every alert and confirm in the app, destructive ones included.
    const { getByRole } = render(<AppModal />)

    await act(async () => {
      showConfirm({ title: "Delete all data", message: "This cannot be undone.", confirmText: "Delete" })
    })

    expect(getByRole("button", { name: "Delete" })).toBeTruthy()
    expect(getByRole("button", { name: "Cancel" })).toBeTruthy()
  })

  it("paints a destructive confirm in the error colour", async () => {
    // showConfirm renders the confirming button last, on the right, and marks it destructive, so
    // the colour is what separates it from the dismissal beside it.
    const { getByRole } = render(<AppModal />)

    await act(async () => {
      showConfirm({ title: "Delete zone", message: "This cannot be undone.", confirmText: "Delete", destructive: true })
    })

    const style = StyleSheet.flatten(getByRole("button", { name: "Delete" }).props.style)
    expect(style.backgroundColor).toBe(lightColors.error)
  })

  it("lets two buttons wrap, with the confirming one on top as Material stacks them", async () => {
    const { getByTestId } = render(<AppModal />)

    await act(async () => {
      showConfirm({ title: "Save the log file?", message: "Read it first.", confirmText: "Choose folder" })
    })

    const row = getByTestId("modal-buttons")
    const labels = within(row)
      .getAllByRole("button")
      .map((b) => within(b).getByText(/.+/).props.children)
    expect(labels).toEqual(["Cancel", "Choose folder"])
    expect(StyleSheet.flatten(row.props.style)).toMatchObject({
      flexDirection: "row",
      flexWrap: "wrap-reverse",
      justifyContent: "flex-end"
    })
  })

  it("scrolls a long message and keeps the buttons outside it, so they stay reachable", async () => {
    const { UNSAFE_getByType } = render(<AppModal />)

    await act(async () => {
      showConfirm({ title: "Save the log file?", message: "Read it first.", confirmText: "Choose folder" })
    })

    const scroll = within(UNSAFE_getByType(ScrollView))
    expect(scroll.getByText("Read it first.")).toBeTruthy()
    expect(scroll.queryByRole("button")).toBeNull()
  })

  it("answers two requests made at the same moment one after the other", async () => {
    const { getByText, queryByText, getByRole } = render(<AppModal />)

    let first: Promise<boolean> = Promise.resolve(false)
    await act(async () => {
      first = showConfirm({ title: "First", message: "", confirmText: "Yes" })
      showAlert("Second", "")
    })
    expect(getByText("First")).toBeTruthy()

    await act(async () => {
      fireEvent.press(getByRole("button", { name: "Yes" }))
    })
    await expect(first).resolves.toBe(true)
    expect(getByText("Second")).toBeTruthy()

    await act(async () => {
      fireEvent.press(getByRole("button", { name: "OK" }))
    })
    expect(queryByText("Second")).toBeNull()
  })

  it("keeps the next dialog when a button is pressed twice before the screen updates", async () => {
    const { getByText, getByRole } = render(<AppModal />)
    await act(async () => {
      showAlert("First", "")
      showAlert("Second", "")
    })

    await act(async () => {
      const ok = getByRole("button", { name: "OK" })
      fireEvent.press(ok)
      fireEvent.press(ok)
    })

    expect(getByText("Second")).toBeTruthy()
  })

  it("asks for text through a field seeded with the current value and resolves the trimmed answer on confirm", async () => {
    const { getByTestId, getByRole } = render(<AppModal />)

    let answer: Promise<string | null> = Promise.resolve(null)
    await act(async () => {
      answer = showPrompt({
        title: "Note",
        initialValue: "Coffee stop",
        placeholder: "Add a note",
        cancelText: "Close"
      })
    })

    expect(getByTestId("prompt-input").props.value).toBe("Coffee stop")
    fireEvent.changeText(getByTestId("prompt-input"), "  Lunch ")
    await act(async () => {
      fireEvent.press(getByRole("button", { name: "Save" }))
    })

    await expect(answer).resolves.toBe("Lunch")
  })

  it("resolves null when the prompt is dismissed, so a caller can tell a cleared note from a closed dialog", async () => {
    const { getByRole } = render(<AppModal />)

    let answer: Promise<string | null> = Promise.resolve("unset")
    await act(async () => {
      answer = showPrompt({ title: "Note", cancelText: "Close" })
    })
    await act(async () => {
      fireEvent.press(getByRole("button", { name: "Close" }))
    })

    await expect(answer).resolves.toBeNull()
  })
})
