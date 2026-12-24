/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useState, useCallback, useMemo, useEffect } from "react"
import { useFocusEffect } from "@react-navigation/native"
import { StyleSheet, View, ScrollView, Linking, DeviceEventEmitter } from "react-native"
import type { RootScreenProps } from "../types/navigation"
import type { SavedTrackingProfile } from "../types/global"
import NativeLocationService from "../services/NativeLocationService"
import { useTracking } from "../contexts/TrackingProvider"
import { useTheme } from "../hooks/useTheme"
import { showAlert } from "../services/modalService"
import { SectionTitle, Card, Container, Divider, ListItem } from "../components"
import {
  Archive,
  ArrowUpDown,
  Cloud,
  Database,
  ExternalLink,
  Heart,
  Info,
  Map,
  MessageCircle,
  Navigation,
  Palette,
  ScrollText,
  Server,
  Sparkles,
  Share2,
  Star,
  UserRoundPen
} from "lucide-react-native"
import { getTimeFormat, getUnitSystem } from "../utils/geo"
import { trackingSummary } from "../utils/dashboardState"
import { describeServer } from "../utils/serverState"
import { describeSyncStatus, syncTint } from "../utils/colotaSyncStatus"
import ColotaServerService, { type SyncStatus } from "../services/ColotaServerService"
import { profileStateLabel } from "../utils/profileRow"
import { dataRowSub, loggingRowSub, offlineMapsRowSub, versionLine } from "../utils/settingsRow"
import { ProfileService } from "../services/ProfileService"
import { loadOfflineAreas, type OfflineAreaInfo } from "../components/features/map/OfflinePackManager"
import { appearanceRowSub } from "../utils/appearance"
import { backupRowSub } from "../utils/backupState"
import { transferRowSub } from "../utils/locationTransfer"
import { logger } from "../utils/logger"
import { useTranslation } from "../i18n/useTranslation"
import { space, RELEASES_URL, ISSUES_URL, SUPPORT_URL, PLAY_STORE_MARKET_URL, PLAY_STORE_WEB_URL } from "../constants"

type Props = RootScreenProps<"Settings">

type AutoExportStatus = Awaited<ReturnType<typeof NativeLocationService.getAutoExportStatus>>

export function SettingsScreen({ navigation }: Props) {
  const { settings, activeProfileId, activeProfileName, tracking } = useTracking()
  const { colors, preference } = useTheme()
  const { t } = useTranslation()

  const [totalCount, setTotalCount] = useState(0)
  const [databaseSizeMB, setDatabaseSizeMB] = useState(0)
  const [queueCount, setQueueCount] = useState(0)
  const [todayCount, setTodayCount] = useState(0)
  const [lastSyncTime, setLastSyncTime] = useState(0)
  const [lastSyncError, setLastSyncError] = useState("")
  const [deviceOnline, setDeviceOnline] = useState(true)
  const [lastBackupAt, setLastBackupAt] = useState<number | null>(null)
  const [profiles, setProfiles] = useState<SavedTrackingProfile[]>([])
  const [autoExport, setAutoExport] = useState<AutoExportStatus | null>(null)
  const [fileLogging, setFileLogging] = useState({ enabled: false, bytes: 0 })
  const [offlineAreas, setOfflineAreas] = useState<OfflineAreaInfo[]>([])
  const [colotaServer, setColotaServer] = useState<string | null>(null)
  const [colotaStatus, setColotaStatus] = useState<SyncStatus | null>(null)
  const [, setFocusTick] = useState(0)

  /** The two cheap reads behind the Connection sub; every sync event re-runs these alone. */
  const readSyncState = useCallback(async () => {
    const [stats, online] = await Promise.allSettled([
      NativeLocationService.getStats(),
      NativeLocationService.isNetworkAvailable()
    ])
    if (stats.status === "fulfilled") {
      setTotalCount(stats.value.total)
      setDatabaseSizeMB(stats.value.databaseSizeMB)
      setQueueCount(stats.value.queued)
      setTodayCount(stats.value.today)
      setLastSyncTime(stats.value.lastSyncTime ?? 0)
      setLastSyncError(stats.value.lastSyncError ?? "")
    } else {
      logger.error("[SettingsScreen] Failed to get stats:", stats.reason)
    }
    if (online.status === "fulfilled") setDeviceOnline(online.value)
  }, [])

  const readColotaStatus = useCallback(async () => {
    const [server, status] = await Promise.allSettled([
      ColotaServerService.getServer(),
      ColotaServerService.getStatus()
    ])
    if (server.status === "fulfilled") setColotaServer(server.value)
    if (status.status === "fulfilled") setColotaStatus(status.value)
    else logger.error("[SettingsScreen] Failed to read the Colota Server status:", status.reason)
  }, [])

  const readAutoExport = useCallback(async () => {
    try {
      setAutoExport(await NativeLocationService.getAutoExportStatus())
    } catch (err) {
      logger.error("[SettingsScreen] Failed to read the auto-export status:", err)
    }
  }, [])

  /** A sub keeps its last value when its own read rejects. */
  const readAll = useCallback(async () => {
    // One batch: the MapLibre pack walk must not wait behind the two sync reads on every focus.
    const [, , savedProfiles, exportStatus, logEnabled, logBytes, areas, lastBackup] = await Promise.allSettled([
      readSyncState(),
      readColotaStatus(),
      ProfileService.getProfiles(),
      NativeLocationService.getAutoExportStatus(),
      NativeLocationService.getSetting("debugFileLoggingEnabled", "false"),
      NativeLocationService.getFileLogSize(),
      loadOfflineAreas(),
      NativeLocationService.getSetting("last_backup_at", "0")
    ])
    if (savedProfiles.status === "fulfilled") setProfiles(savedProfiles.value)
    if (exportStatus.status === "fulfilled") setAutoExport(exportStatus.value)
    setFileLogging((prev) => ({
      enabled: logEnabled.status === "fulfilled" ? logEnabled.value === "true" : prev.enabled,
      bytes: logBytes.status === "fulfilled" ? logBytes.value : prev.bytes
    }))
    if (areas.status === "fulfilled") setOfflineAreas(areas.value)
    if (lastBackup.status === "fulfilled") setLastBackupAt(Number(lastBackup.value ?? 0) || null)
    // The Appearance sub reads a module cache, not state, so a focus needs a render of its own.
    setFocusTick((tick) => tick + 1)
  }, [readSyncState, readColotaStatus])

  useFocusEffect(
    useCallback(() => {
      readAll()
      const subs = [
        DeviceEventEmitter.addListener("onLocationUpdate", readSyncState),
        DeviceEventEmitter.addListener("onSyncProgress", readSyncState),
        DeviceEventEmitter.addListener("onSyncError", readSyncState),
        DeviceEventEmitter.addListener("onAutoExportComplete", readAutoExport),
        DeviceEventEmitter.addListener("onColotaSync", readColotaStatus)
      ]
      return () => subs.forEach((s) => s.remove())
    }, [readAll, readSyncState, readAutoExport, readColotaStatus])
  )

  useEffect(() => {
    readSyncState()
  }, [settings.isOfflineMode, settings.endpoint, readSyncState])

  const server = useMemo(
    () =>
      describeServer({
        offline: settings.isOfflineMode,
        endpoint: settings.endpoint,
        deviceOnline,
        queued: queueCount,
        today: todayCount,
        lastSyncTime,
        lastSyncError
      }),
    [settings.isOfflineMode, settings.endpoint, deviceOnline, queueCount, todayCount, lastSyncTime, lastSyncError]
  )

  const syncSummary = useMemo(
    () => trackingSummary(settings.interval, settings.distance, settings.syncInterval, settings.isOfflineMode),
    [settings.interval, settings.distance, settings.syncInterval, settings.isOfflineMode]
  )

  // No memo: the getters read a module cache, and keying on `preference` alone would freeze units and clock.
  const appearanceSummary = appearanceRowSub(preference, getUnitSystem(), getTimeFormat())

  // A rename alone sends no switch event, so the saved name goes first.
  const activeName = profiles.find((p) => p.id === activeProfileId)?.name ?? activeProfileName
  const profileSummary = profiles.length === 0 ? t("settings.profiles.none") : profileStateLabel(activeName, tracking)
  const inForce = profiles.length > 0 && tracking && !!activeName
  const serverTint = syncTint(server.tone, colors)
  const colotaLine = colotaStatus ? describeSyncStatus(colotaStatus) : null

  const openLink = useCallback(
    async (url: string, fallback?: string) => {
      try {
        await Linking.openURL(url)
      } catch (err) {
        if (fallback) {
          openLink(fallback)
          return
        }
        logger.error("[SettingsScreen] Failed to open a link:", err)
        showAlert(t("common.error"), t("settings.linkError"), "error")
      }
    },
    [t]
  )

  const isPlayBuild = NativeLocationService.getBuildConfig()?.FLAVOR === "gms"

  return (
    <Container>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.section}>
          <SectionTitle>{t("settings.section.tracking")}</SectionTitle>
          <Card rows>
            <ListItem
              testID="nav-connection"
              icon={Cloud}
              iconColor={serverTint}
              label={t("screen.connection")}
              sub={server.rowSub}
              subLines={2}
              onPress={() => navigation.navigate("Connection")}
            />
            {colotaServer !== null && (
              <>
                <Divider tight inset />
                <ListItem
                  testID="nav-colota-server"
                  icon={Server}
                  iconColor={syncTint(colotaLine?.tone, colors)}
                  label={t("screen.colotaServer")}
                  sub={colotaLine?.text}
                  subLines={2}
                  onPress={() => navigation.navigate("Colota Server")}
                />
              </>
            )}
            <Divider tight inset />
            <ListItem
              testID="nav-tracking-sync"
              icon={Navigation}
              label={t("screen.trackingSync")}
              sub={syncSummary}
              onPress={() => navigation.navigate("Tracking & Sync")}
            />
            <Divider tight inset />
            <ListItem
              testID="nav-tracking-profiles"
              icon={UserRoundPen}
              iconColor={inForce ? colors.success : undefined}
              label={t("screen.trackingProfiles")}
              sub={profileSummary}
              onPress={() => navigation.navigate("Tracking Profiles")}
            />
          </Card>
        </View>

        <View style={styles.section}>
          <SectionTitle>{t("settings.section.display")}</SectionTitle>
          <Card rows>
            <ListItem
              testID="nav-appearance"
              icon={Palette}
              label={t("screen.appearance")}
              sub={appearanceSummary}
              onPress={() => navigation.navigate("Appearance")}
            />
            <Divider tight inset />
            <ListItem
              testID="nav-offline-maps"
              icon={Map}
              label={t("screen.offlineMaps")}
              sub={offlineMapsRowSub(offlineAreas)}
              onPress={() => navigation.navigate("Offline Maps")}
            />
          </Card>
        </View>

        <View style={styles.section}>
          <SectionTitle>{t("settings.section.data")}</SectionTitle>
          <Card rows>
            <ListItem
              testID="nav-data-management"
              icon={Database}
              label={t("screen.dataManagement")}
              sub={dataRowSub(totalCount, databaseSizeMB)}
              onPress={() => navigation.navigate("Data Management")}
            />
            <Divider tight inset />
            <ListItem
              testID="nav-export-import"
              icon={ArrowUpDown}
              label={t("screen.exportImport")}
              sub={transferRowSub(autoExport)}
              subLines={2}
              onPress={() => navigation.navigate("Export & Import")}
            />
            <Divider tight inset />
            <ListItem
              testID="nav-backup-restore"
              icon={Archive}
              label={t("screen.backupRestore")}
              sub={backupRowSub(lastBackupAt)}
              onPress={() => navigation.navigate("Backup & Restore")}
            />
            <Divider tight inset />
            <ListItem
              testID="nav-share-setup"
              icon={Share2}
              label={t("screen.shareSetup")}
              sub={t("settings.shareSetup.sub")}
              onPress={() => navigation.navigate("Share Setup")}
            />
          </Card>
        </View>

        <View style={styles.section}>
          <SectionTitle>{t("settings.section.help")}</SectionTitle>
          <Card rows>
            <ListItem
              testID="nav-logging"
              icon={ScrollText}
              label={t("screen.logging")}
              sub={loggingRowSub(fileLogging.enabled, fileLogging.bytes)}
              onPress={() => navigation.navigate("Logging")}
            />
            <Divider tight inset />
            <ListItem
              testID="nav-feedback"
              icon={MessageCircle}
              label={t("settings.feedback")}
              sub="github.com/dietrichmax/colota/issues"
              trailingIcon={ExternalLink}
              accessibilityRole="link"
              onPress={() => openLink(ISSUES_URL)}
            />
            <Divider tight inset />
            <ListItem
              testID="nav-whats-new"
              icon={Sparkles}
              label={t("settings.whatsNew")}
              sub="colota.app/releases"
              trailingIcon={ExternalLink}
              accessibilityRole="link"
              onPress={() => openLink(RELEASES_URL)}
            />
          </Card>
        </View>

        <View style={styles.section}>
          <SectionTitle>{t("settings.section.about")}</SectionTitle>
          <Card rows>
            {isPlayBuild && (
              <>
                <ListItem
                  testID="nav-rate"
                  icon={Star}
                  label={t("settings.rate")}
                  sub="Google Play"
                  trailingIcon={ExternalLink}
                  accessibilityRole="link"
                  accessibilityHint={t("settings.rate.hint")}
                  onPress={() => openLink(PLAY_STORE_MARKET_URL, PLAY_STORE_WEB_URL)}
                />
                <Divider tight inset />
              </>
            )}
            <ListItem
              testID="nav-support"
              icon={Heart}
              label={t("settings.thanks")}
              sub="mxd.codes/support"
              trailingIcon={ExternalLink}
              accessibilityRole="link"
              onPress={() => openLink(SUPPORT_URL)}
            />
            <Divider tight inset />
            <ListItem
              testID="nav-about"
              icon={Info}
              label={t("screen.aboutColota")}
              sub={t("settings.version", { version: versionLine(NativeLocationService.getBuildConfig()) })}
              onPress={() => navigation.navigate("About Colota")}
            />
          </Card>
        </View>
      </ScrollView>
    </Container>
  )
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: space.xxl
  },
  section: {
    marginBottom: space.xl
  }
})
