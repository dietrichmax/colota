/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export type ThemeMode = "light" | "dark"

// Material's pressed state layer: 10 percent of the element's own content colour, appended to a hex token.
export const STATE_LAYER_ALPHA = "1A"

export interface ThemeColors {
  primary: string
  primaryDark: string
  primaryContainer: string
  onPrimaryContainer: string
  border: string
  well: string

  success: string
  warning: string
  error: string
  info: string

  background: string
  backgroundElevated: string
  card: string
  /** Docks, dialogs, banners and map discs: what floats over content. Never a list card. */
  surfaceRaised: string
  surface: string

  text: string
  textSecondary: string
  textLight: string
  textDisabled: string

  borderLight: string
  divider: string

  placeholder: string
  link: string

  overlay: string
  textOnPrimary: string
}

export const lightColors: ThemeColors = {
  primary: "#202124",
  primaryDark: "#202124",
  primaryContainer: "#D4D6DA",
  onPrimaryContainer: "#202124",
  well: "#EFF0F3",

  success: "#2E7D32",
  warning: "#C2410C",
  error: "#D32F2F",
  info: "#1870C8",

  background: "#FFFFFF",
  backgroundElevated: "#FFFFFF",
  card: "#FFFFFF",
  surfaceRaised: "#FFFFFF",
  surface: "#FFFFFF",

  text: "#202124",
  textSecondary: "#585B60",
  textLight: "#585B60",
  textDisabled: "#96989D",

  border: "#85888D",
  borderLight: "#D4D6DA",
  divider: "#D4D6DA",

  placeholder: "#96989D",
  link: "#202124",
  overlay: "rgba(0, 0, 0, 0.5)",

  textOnPrimary: "#FFFFFF"
}

export const darkColors: ThemeColors = {
  primary: "#E6E8EB",
  primaryDark: "#E6E8EB",
  primaryContainer: "#35373A",
  onPrimaryContainer: "#E6E8EB",
  well: "#26282B",

  success: "#4CAF50",
  warning: "#FB923C",
  error: "#F16765",
  info: "#5793F5",

  background: "#121314",
  backgroundElevated: "#121314",
  card: "#121314",
  surfaceRaised: "#26282B",
  surface: "#121314",

  text: "#E6E8EB",
  textSecondary: "#9FA1A6",
  textLight: "#9FA1A6",
  textDisabled: "#616367",

  border: "#7D8086",
  borderLight: "#35373A",
  divider: "#35373A",

  placeholder: "#616367",
  link: "#E6E8EB",
  overlay: "rgba(0, 0, 0, 0.7)",

  textOnPrimary: "#121314"
}
