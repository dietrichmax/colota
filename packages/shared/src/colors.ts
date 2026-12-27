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
  primary: "#242528",
  primaryDark: "#303136",
  primaryContainer: "#D4D6DA",
  onPrimaryContainer: "#303136",
  well: "#EDEEF0",

  success: "#2E7D32",
  warning: "#C2410C",
  error: "#D32F2F",
  info: "#1870C8",

  background: "#F6F6F7",
  backgroundElevated: "#FFFFFF",
  card: "#FFFFFF",
  surfaceRaised: "#FFFFFF",
  surface: "#FFFFFF",

  text: "#202124",
  textSecondary: "#5F6368",
  textLight: "#697077",
  textDisabled: "#9AA0A6",

  border: "#82858B",
  borderLight: "#D4D6DA",
  divider: "#D4D6DA",

  placeholder: "#5F6368",
  link: "#303136",
  overlay: "rgba(0, 0, 0, 0.5)",

  textOnPrimary: "#FFFFFF"
}

export const darkColors: ThemeColors = {
  primary: "#E8EAED",
  primaryDark: "#D4D6DA",
  primaryContainer: "#3D3F44",
  onPrimaryContainer: "#F4F5F6",
  well: "#2B2D30",

  success: "#4CAF50",
  warning: "#FB923C",
  error: "#F16765",
  info: "#5793F5",

  background: "#121314",
  backgroundElevated: "#1E1F22",
  card: "#1E1F22",
  surfaceRaised: "#26282B",
  surface: "#1E1F22",

  text: "#E8EAED",
  textSecondary: "#B7BAC0",
  textLight: "#949494",
  textDisabled: "#666666",

  border: "#80848A",
  borderLight: "#393B40",
  divider: "#393B40",

  placeholder: "#B7BAC0",
  link: "#E8EAED",
  overlay: "rgba(0, 0, 0, 0.7)",

  textOnPrimary: "#121314"
}
