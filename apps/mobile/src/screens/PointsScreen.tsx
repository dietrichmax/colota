/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useLayoutEffect } from "react"
import { StyleSheet, Text, View } from "react-native"
import { Container } from "../components"
import { dayTitle } from "../components/features/inspector/DayHeader"
import { LocationTable } from "../components/features/inspector/LocationTable"
import { useTracking } from "../contexts/TrackingProvider"
import { useTheme } from "../hooks/useTheme"
import { fontSizes, fonts, lineHeights, type } from "../styles/typography"
import type { RootScreenProps } from "../types/navigation"
import { useTranslation } from "../i18n/useTranslation"

export function PointsScreen({ navigation, route }: RootScreenProps<"Points">) {
  const { date, locations } = route.params
  const { settings } = useTracking()
  const { colors } = useTheme()
  const { t } = useTranslation()

  const renderTitle = useCallback(
    () => (
      <View>
        <Text style={[styles.title, { color: colors.text }]}>{t("screen.points")}</Text>
        <Text style={[styles.caption, { color: colors.textSecondary }]}>
          {dayTitle(new Date(date))} ·{" "}
          {t("history.points", { count: locations.length, n: locations.length.toLocaleString() })}
        </Text>
      </View>
    ),
    [colors, date, locations.length, t]
  )
  useLayoutEffect(() => navigation.setOptions({ headerTitle: renderTitle }), [navigation, renderTitle])

  const showOnMap = useCallback(
    (pointId: number) => navigation.popTo("Location History", { pointId }, { merge: true }),
    [navigation]
  )

  return (
    <Container>
      <LocationTable
        locations={locations}
        colors={colors}
        hasEndpoint={settings.endpoint.trim().length > 0}
        onSelectPoint={showOnMap}
      />
    </Container>
  )
}

const styles = StyleSheet.create({
  title: {
    ...type.heading
  },
  caption: {
    fontSize: fontSizes.description,
    lineHeight: lineHeights.description,
    ...fonts.regular
  }
})
