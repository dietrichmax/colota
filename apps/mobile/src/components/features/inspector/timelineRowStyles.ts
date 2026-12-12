/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { StyleSheet } from "react-native"
import { fontSizes, fonts, lineHeights } from "../../../styles/typography"
import { size, space } from "../../../constants"

export const rowStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.lg,
    minHeight: size.row,
    paddingVertical: space.md,
    marginHorizontal: -space.lg,
    paddingHorizontal: space.lg
  },
  glyph: {
    width: size.icon.md,
    alignItems: "center"
  },
  column: {
    flex: 1
  },
  titleRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-start",
    gap: space.sm
  },
  title: {
    flexGrow: 1,
    fontSize: fontSizes.label,
    ...fonts.semiBold
  },
  time: {
    fontSize: fontSizes.caption,
    lineHeight: lineHeights.caption,
    ...fonts.regular,
    fontVariant: ["tabular-nums"]
  },
  detail: {
    fontSize: fontSizes.description,
    lineHeight: lineHeights.description,
    ...fonts.regular,
    marginTop: space.xxs
  }
})
