/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { ScrollView } from "react-native"
import { ScreenProps } from "../types/global"
import { Container } from "../components"
import { MtlsSection } from "../components/features/settings/MtlsSection"
import { screenContent } from "../styles/screen"

export function MtlsSettingsScreen({}: ScreenProps) {
  return (
    <Container>
      <ScrollView
        contentContainerStyle={screenContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <MtlsSection />
      </ScrollView>
    </Container>
  )
}
