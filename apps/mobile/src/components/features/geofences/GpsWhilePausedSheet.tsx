/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { StyleSheet, View } from "react-native"
import { Button, Description, FieldMessage, SettingRow, Toggle } from "../../index"
import { BottomSheet } from "../../ui/BottomSheet"
import { space } from "../../../constants"
import { StepperField } from "./StepperField"
import { useTranslation } from "../../../i18n/useTranslation"
import { isPositiveInt } from "../../../utils/settingsValidation"
import { MINUTE_STEPS } from "../../../utils/zoneSteps"

type Props = {
  visible: boolean
  onClose: () => void
  onWifi: boolean
  onWifiChange: (on: boolean) => void
  onMotionless: boolean
  onMotionlessChange: (on: boolean) => void
  timeout: string
  onTimeoutChange: (minutes: string) => void
}

/** What turns GPS off while the zone isn't recorded. */
export function GpsWhilePausedSheet({
  visible,
  onClose,
  onWifi,
  onWifiChange,
  onMotionless,
  onMotionlessChange,
  timeout,
  onTimeoutChange
}: Props) {
  const { t } = useTranslation()
  const invalid = onMotionless && !isPositiveInt(timeout)

  return (
    <BottomSheet visible={visible} title={t("geofenceEditor.gps")} onRequestClose={onClose}>
      <View style={styles.content}>
        <Description>{t("geofenceEditor.gps.hint")}</Description>
        <SettingRow label={t("geofenceEditor.wifi")} hint={t("geofenceEditor.wifi.hint")}>
          <Toggle
            accessibilityLabel={t("geofenceEditor.wifi")}
            testID="pause-wifi-toggle"
            value={onWifi}
            onValueChange={onWifiChange}
          />
        </SettingRow>
        <SettingRow label={t("geofenceEditor.motionless")} hint={t("geofenceEditor.motionless.hint")}>
          <Toggle
            accessibilityLabel={t("geofenceEditor.motionless")}
            testID="pause-motionless-toggle"
            value={onMotionless}
            onValueChange={onMotionlessChange}
          />
        </SettingRow>
        {onMotionless && (
          <>
            <StepperField
              label={t("geofenceEditor.timeout")}
              accessibilityLabel={t("geofenceEditor.timeout.a11y")}
              value={timeout}
              onChange={onTimeoutChange}
              unit={t("unit.min")}
              steps={MINUTE_STEPS}
              keyboardType="number-pad"
              placeholder="1"
              testID="motionless-timeout-input"
            />
            {invalid && (
              <FieldMessage variant="error" style={styles.error}>
                {t("geofenceEditor.atLeastMinute")}
              </FieldMessage>
            )}
          </>
        )}
        {onWifi && onMotionless && <Description>{t("geofenceEditor.combined")}</Description>}
        <Button title={t("common.done")} onPress={onClose} disabled={invalid} style={styles.done} />
      </View>
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: space.md
  },
  error: {
    marginBottom: space.lg
  },
  done: {
    marginTop: space.md
  }
})
