/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { ScrollView } from "react-native"
import { Card, Container, Divider, ListItem } from "../components"
import { IMPORT_APPS, IMPORT_APP_ORDER } from "../utils/importApps"
import type { ScreenProps } from "../types/global"
import { useTranslation } from "../i18n/useTranslation"
import { screenContent } from "../styles/screen"

export function ImportAppsScreen({ navigation }: ScreenProps) {
  const { t } = useTranslation()

  return (
    <Container>
      <ScrollView contentContainerStyle={screenContent}>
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
