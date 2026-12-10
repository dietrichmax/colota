/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { ScrollView, StyleSheet } from "react-native"
import { Card, Container, Divider, ListItem } from "../components"
import { IMPORT_APPS, IMPORT_APP_ORDER } from "../utils/importApps"
import { space } from "../constants"
import type { ScreenProps } from "../types/global"
import { useTranslation } from "../i18n/useTranslation"

export function ImportAppsScreen({ navigation }: ScreenProps) {
  const { t } = useTranslation()

  return (
    <Container>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <Card rows>
          {IMPORT_APP_ORDER.map((id, index) => (
            <React.Fragment key={id}>
              {index > 0 && <Divider tight inset />}
              <ListItem
                testID={`import-app-${id}`}
                icon={IMPORT_APPS[id].icon}
                label={IMPORT_APPS[id].label}
                sub={t(IMPORT_APPS[id].fileKey)}
                onPress={() => navigation.navigate("Import App", { app: id })}
              />
            </React.Fragment>
          ))}
        </Card>
      </ScrollView>
    </Container>
  )
}

const styles = StyleSheet.create({
  scrollContent: { paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.xxl }
})
