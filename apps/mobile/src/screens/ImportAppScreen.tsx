/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useLayoutEffect, useRef } from "react"
import { ScrollView, StyleSheet, Text, View } from "react-native"
import { Download } from "lucide-react-native"
import { Button, Card, Container, FieldMessage } from "../components"
import { useTheme } from "../hooks/useTheme"
import ImportService from "../services/ImportService"
import { showAlert } from "../services/modalService"
import { logger } from "../utils/logger"
import { IMPORT_APPS } from "../utils/importApps"
import { space } from "../constants"
import { fontSizes, fonts, lineHeights } from "../styles/typography"
import type { RootScreenProps } from "../types/navigation"
import { useTranslation } from "../i18n/useTranslation"

export function ImportAppScreen({ navigation, route }: RootScreenProps<"Import App">) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const app = IMPORT_APPS[route.params.app]
  const picking = useRef(false)

  useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: app.label })
  }, [navigation, app.label])

  const chooseFile = useCallback(async () => {
    if (picking.current) return
    picking.current = true
    try {
      const source = await ImportService.pickImportSource()
      if (source) navigation.popTo("Export & Import", { importUri: source.uri }, { merge: true })
    } catch (err) {
      logger.error("[ImportAppScreen] pickImportSource failed:", err)
      showAlert(t("transfer.picker.title"), t("transfer.picker.message"), "error")
    } finally {
      picking.current = false
    }
  }, [navigation, t])

  return (
    <Container>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <Card>
          {app.stepKeys.map((key, index) => (
            <View key={key} accessible style={[styles.step, index > 0 && styles.stepGap]}>
              <Text style={[styles.number, { color: colors.textSecondary }]}>{index + 1}</Text>
              <Text style={[styles.text, { color: colors.text }]}>{t(key)}</Text>
            </View>
          ))}
        </Card>
        {app.noteKey ? <FieldMessage>{t(app.noteKey)}</FieldMessage> : null}
        <Button
          variant="primary"
          icon={Download}
          title={t("importApp.choose")}
          testID="choose-file-btn"
          onPress={chooseFile}
        />
      </ScrollView>
    </Container>
  )
}

const styles = StyleSheet.create({
  scrollContent: { paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.xxl },
  step: { flexDirection: "row", gap: space.md },
  stepGap: { marginTop: space.md },
  number: { fontSize: fontSizes.body, ...fonts.semiBold, lineHeight: lineHeights.body },
  text: { flex: 1, fontSize: fontSizes.body, ...fonts.regular, lineHeight: lineHeights.body }
})
