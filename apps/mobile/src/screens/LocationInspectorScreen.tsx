/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useState, useEffect, useRef, useCallback, useMemo, useLayoutEffect } from "react"
import { AccessibilityInfo, View, StyleSheet, BackHandler, useWindowDimensions } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useFocusEffect } from "@react-navigation/native"
import {
  ChartNoAxesColumn,
  CirclePause,
  EllipsisVertical,
  Merge,
  RotateCcwClock,
  Upload,
  Trash2,
  X
} from "lucide-react-native"
import {
  Container,
  DayHeader,
  DayPickerModal,
  InspectorDock,
  SpinningLoader,
  TrackMap,
  HeaderAction
} from "../components"
import type { DockContent } from "../components/features/inspector/InspectorDock"
import { dayLongDate, dayTitle } from "../components/features/inspector/DayHeader"
import { DaySheet } from "../components/features/inspector/DaySheet"
import { stayRowKey, tripRowKey } from "../components/features/inspector/TimelineList"
import { ExportFormatDialog } from "../components/ui/ExportFormatDialog"
import { useTheme } from "../hooks/useTheme"
import { useMapSheet } from "../hooks/useMapSheet"
import { useTimeout } from "../hooks/useTimeout"
import { usePlaces } from "../hooks/usePlaces"
import { useTracking } from "../contexts/TrackingProvider"
import { Trip, LocationCoords, BoundaryAction, type DailyStat } from "../types/global"
import ColotaServerService from "../services/ColotaServerService"
import NativeLocationService from "../services/NativeLocationService"
import { deletesToTrash } from "../utils/accountTrash"
import { logger } from "../utils/logger"
import { formatTime, startOfDaySec, endOfDaySec } from "../utils/geo"
import { segmentTrips, getTripColor, buildBoundaryOverrideMap, gapsBetweenTrips } from "../utils/trips"
import { timelineOf, type Stay } from "../utils/timeline"
import { placeFromZone } from "../utils/zonePlace"
import { newPlaceTakes } from "@colota/shared"
import { EXPORT_FORMATS, type ExportFormat } from "../utils/exportConverters"
import {
  EMPTY_MONTH,
  dateFromKey,
  dayKey,
  emptyDayVariant,
  exportMessage,
  findLastDayWithData,
  isAdjacentSelection,
  lastDaySub,
  monthKey,
  type LastDay,
  type MonthData
} from "../utils/inspectorDay"
import { showAlert, showChoice, showConfirm } from "../services/modalService"
import type { RootScreenProps } from "../types/navigation"
import { useTranslation } from "../i18n/useTranslation"
import { t as translate } from "../i18n/t"
import { LOADING_INDICATOR_DELAY_MS, size, space } from "../constants"

const NO_SELECTION = new Set<number>()

/** `id` is a point's id, a stay's key or a trip's start time, because an edit changes the trip numbers. */
type Picked = { kind: "point" | "trip" | "stay"; id: number }

type ExportRequest = { title: string; message: string; resolve: (format: ExportFormat | null) => void }

export function LocationHistoryScreen({ navigation, route }: RootScreenProps<"Location History">) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const { settings, tracking } = useTracking()
  const insets = useSafeAreaInsets()
  const { height: windowHeight } = useWindowDimensions()
  const sheet = useMapSheet("historySheet")
  const { setPosition: setSheetPosition } = sheet

  const [mapDate, setMapDate] = useState(() => {
    const initialDate = route?.params?.initialDate
    return initialDate ? new Date(initialDate) : new Date()
  })
  const [trackLocations, setTrackLocations] = useState<LocationCoords[]>([])
  // Note edits stay out of trackLocations so a save does not hand the map a new array.
  const [noteOverrides, setNoteOverrides] = useState<Record<number, string | undefined>>({})
  const withNotes = useCallback(
    (locs: LocationCoords[]) =>
      Object.keys(noteOverrides).length === 0
        ? locs
        : locs.map((l) => (l.id != null && l.id in noteOverrides ? { ...l, note: noteOverrides[l.id] } : l)),
    [noteOverrides]
  )

  const [boundaryOverrides, setBoundaryOverrides] = useState<Map<string, BoundaryAction>>(() => new Map())
  const [fitVersion, setFitVersion] = useState(0)
  const [loading, setLoading] = useState(true)
  const [showSpinner, setShowSpinner] = useState(false)
  const [lastDay, setLastDay] = useState<LastDay | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [selected, setSelected] = useState(NO_SELECTION)
  const [dockHeight, setDockHeight] = useState(0)

  const [daysWithData, setDaysWithData] = useState(() => new Set<string>())
  const [monthStats, setMonthStats] = useState<ReadonlyMap<string, DailyStat>>(EMPTY_MONTH.stats)
  const monthCache = useRef<Map<string, MonthData>>(new Map())
  const monthReads = useRef<Map<string, Promise<MonthData>>>(new Map())

  const trips = useMemo(
    () => segmentTrips(trackLocations, undefined, boundaryOverrides),
    [trackLocations, boundaryOverrides]
  )
  const places = usePlaces()
  const timeline = useMemo(() => timelineOf(trackLocations, trips, places ?? []), [trackLocations, trips, places])
  const stays = useMemo(() => timeline.flatMap((entry) => (entry.kind === "stay" ? [entry.stay] : [])), [timeline])
  const selectedPoint = picked?.kind === "point" ? trackLocations.find((l) => l.id === picked.id) : undefined
  const focusedTrip = picked?.kind === "trip" ? trips.find((trip) => trip.startTime === picked.id) : undefined
  const pickedStay = picked?.kind === "stay" ? stays.find((stay) => stay.key === picked.id) : undefined
  // Clear a pick that is gone after an edit, or it would be picked again if the same trip comes back.
  useEffect(() => {
    if (picked && !selectedPoint && !focusedTrip && !pickedStay) setPicked(null)
  }, [picked, selectedPoint, focusedTrip, pickedStay])
  const dayDistanceMeters = useMemo(() => trips.reduce((sum, trip) => sum + trip.distance, 0), [trips])
  const isToday = dayKey(mapDate) === dayKey(new Date())
  const hasEndpoint = settings.endpoint.trim().length > 0
  const selecting = selected.size > 0

  const mapDateRef = useRef(mapDate)
  mapDateRef.current = mapDate
  const fetchTrackIdRef = useRef(0)
  const fetchMonthIdRef = useRef(0)
  const deletingPointRef = useRef(false)
  const editingTripsRef = useRef(false)
  const wasSelectingRef = useRef(false)

  const { set: startSpinnerTimer, clear: clearSpinnerTimer } = useTimeout()
  useEffect(() => {
    if (!loading) {
      clearSpinnerTimer()
      setShowSpinner(false)
      return
    }
    startSpinnerTimer(() => setShowSpinner(true), LOADING_INDICATOR_DELAY_MS)
  }, [loading, startSpinnerTimer, clearSpinnerTimer])

  const readMonth = useCallback(async (year: number, month: number): Promise<MonthData> => {
    try {
      const start = new Date(year, month, 1)
      const end = new Date(year, month + 1, 0, 23, 59, 59)
      const startTs = Math.floor(start.getTime() / 1000)
      const endTs = Math.floor(end.getTime() / 1000)
      const [days, stats] = await Promise.all([
        NativeLocationService.getDaysWithData(startTs, endTs),
        NativeLocationService.getDailyStats(startTs, endTs)
      ])
      return { days: new Set(days), stats: new Map(stats.map((s) => [s.day, s] as const)) }
    } catch (err) {
      logger.error("[LocationHistory] Failed to fetch days with data:", err)
      return EMPTY_MONTH
    }
  }, [])

  const prefetchMonth = useCallback(
    async (year: number, month: number): Promise<MonthData> => {
      const key = monthKey(year, month)
      const cached = monthCache.current.get(key)
      if (cached) return cached
      const running = monthReads.current.get(key)
      if (running) return running
      const read = readMonth(year, month)
      monthReads.current.set(key, read)
      const data = await read
      // An edit or a return to the screen drops the read, so its result is not cached.
      if (monthReads.current.get(key) === read) {
        monthReads.current.delete(key)
        if (data !== EMPTY_MONTH) monthCache.current.set(key, data)
      }
      return data
    },
    [readMonth]
  )

  const fetchDaysWithData = useCallback(
    async (year: number, month: number) => {
      const id = ++fetchMonthIdRef.current
      const data = await prefetchMonth(year, month)
      if (id !== fetchMonthIdRef.current) return
      setDaysWithData(new Set(data.days))
      setMonthStats(data.stats)
    },
    [prefetchMonth]
  )

  const fetchTrackData = useCallback(async () => {
    const id = ++fetchTrackIdRef.current
    setLoading(true)
    try {
      const [result, overrides] = await Promise.all([
        NativeLocationService.getLocationsByDateRange(startOfDaySec(mapDate), endOfDaySec(mapDate)),
        NativeLocationService.getBoundaryOverrides()
      ])
      const locations: LocationCoords[] = result || []
      let last: LastDay | null = null
      if (locations.length === 0) {
        if (id !== fetchTrackIdRef.current) return
        // Clear the old day first, because the search can read many months.
        setTrackLocations([])
        last = await findLastDayWithData(mapDate, prefetchMonth)
      }
      if (id !== fetchTrackIdRef.current) return
      setTrackLocations(locations)
      setBoundaryOverrides(buildBoundaryOverrideMap(overrides))
      setNoteOverrides({})
      setLastDay(last)
      setFitVersion((v) => v + 1)
      setLoading(false)
    } catch (err) {
      logger.error("[LocationHistory] Track fetch error:", err)
      if (id !== fetchTrackIdRef.current) return
      setTrackLocations([])
      setBoundaryOverrides(new Map())
      setNoteOverrides({})
      setLastDay(null)
      setFitVersion((v) => v + 1)
      setLoading(false)
      // The non-hook t, so a language change never refetches the day and drops the selection.
      showAlert(translate("history.loadFailed.title"), translate("history.loadFailed.message"), "error")
    }
  }, [mapDate, prefetchMonth])

  const invalidateMonth = useCallback(() => {
    monthCache.current.delete(monthKey(mapDate.getFullYear(), mapDate.getMonth()))
  }, [mapDate])

  // Must stay above the fetch: a running read may predate an edit on another screen.
  useFocusEffect(
    useCallback(() => {
      monthReads.current.clear()
    }, [])
  )

  useFocusEffect(
    useCallback(() => {
      invalidateMonth()
      fetchTrackData()
      fetchDaysWithData(mapDate.getFullYear(), mapDate.getMonth())
    }, [invalidateMonth, fetchTrackData, fetchDaysWithData, mapDate])
  )

  const refreshAfterEdit = useCallback(async () => {
    invalidateMonth()
    monthReads.current.clear()
    // The day may have changed while the edit was saved; its own load is running then.
    if (dayKey(mapDateRef.current) === dayKey(mapDate)) await fetchTrackData()
    await fetchDaysWithData(mapDateRef.current.getFullYear(), mapDateRef.current.getMonth())
  }, [invalidateMonth, mapDate, fetchTrackData, fetchDaysWithData])

  const exitSelection = useCallback(() => setSelected(NO_SELECTION), [])

  const changeDay = useCallback((date: Date) => {
    setMapDate(date)
    setPicked(null)
  }, [])

  const stepDay = useCallback(
    (delta: number) => changeDay(new Date(mapDate.getFullYear(), mapDate.getMonth(), mapDate.getDate() + delta)),
    [mapDate, changeDay]
  )

  // Trip Detail renders what it is handed, so notes saved this visit have to travel with it.
  const openTrip = useCallback(
    (index: number) => {
      const trip = trips.find((candidate) => candidate.index === index)
      if (!trip) return
      const withSessionNotes = (value: Trip) => ({ ...value, locations: withNotes(value.locations) })
      navigation.navigate("Trip Detail", { trip: withSessionNotes(trip), trips: trips.map(withSessionNotes) })
    },
    [navigation, trips, withNotes]
  )

  const exportTrips = useCallback(
    async (format: ExportFormat, tripsToExport: Trip[]) => {
      if (tripsToExport.length === 0) return
      try {
        const dateStr = dayKey(mapDate)
        const isSingle = tripsToExport.length === 1
        const label = isSingle ? t("history.trip", { index: tripsToExport[0].index }) : t("history.tripsLabel")
        const fileName = `colota_${isSingle ? `trip${tripsToExport[0].index}` : "trips"}_${dateStr}${
          EXPORT_FORMATS[format].extension
        }`
        const filePath = await NativeLocationService.exportTripsToFile(
          tripsToExport.map((trip) => ({
            index: trip.index,
            color: getTripColor(trip.index),
            startTs: trip.startTime,
            endTs: trip.endTime
          })),
          format,
          fileName
        )
        await NativeLocationService.shareFile(
          filePath,
          EXPORT_FORMATS[format].mimeType,
          t("history.shareSubject", { label, date: dateStr })
        )
      } catch (error) {
        logger.error("[LocationHistory] Trip export failed:", error)
        showAlert(t("history.exportFailed.title"), t("history.exportFailed.message"), "error")
      }
    },
    [mapDate, t]
  )

  const [exportRequest, setExportRequest] = useState<ExportRequest | null>(null)
  const chooseExportFormat = useCallback(
    (title: string, message: string) =>
      new Promise<ExportFormat | null>((resolve) => setExportRequest({ title, message, resolve })),
    []
  )
  const settleExport = useCallback(
    (format: ExportFormat | null) => {
      exportRequest?.resolve(format)
      setExportRequest(null)
    },
    [exportRequest]
  )

  const handleExportDay = useCallback(async () => {
    const format = await chooseExportFormat(
      t("history.exportDay"),
      exportMessage(dayTitle(mapDate), trips.length, dayDistanceMeters)
    )
    if (format) await exportTrips(format, trips)
  }, [mapDate, trips, dayDistanceMeters, exportTrips, chooseExportFormat, t])

  const selectedTrips = useMemo(() => trips.filter((trip) => selected.has(trip.index)), [trips, selected])
  const canMerge = isAdjacentSelection(selected)

  const handleExportSelected = useCallback(async () => {
    if (selectedTrips.length === 0) return
    const distance = selectedTrips.reduce((sum, trip) => sum + trip.distance, 0)
    const format = await chooseExportFormat(
      selectedTrips.length === 1
        ? t("history.exportTrip", { index: selectedTrips[0].index })
        : t("history.exportTrips", { count: selectedTrips.length, n: selectedTrips.length }),
      exportMessage(dayTitle(mapDate), selectedTrips.length, distance)
    )
    if (format) await exportTrips(format, selectedTrips)
  }, [selectedTrips, mapDate, exportTrips, chooseExportFormat, t])

  const handleMergeSelected = useCallback(async () => {
    if (editingTripsRef.current) return
    editingTripsRef.current = true
    try {
      if (!canMerge) {
        showAlert(t("history.merge.title"), t("history.merge.adjacent"), "info")
        return
      }
      const sorted = [...selectedTrips].sort((a, b) => a.index - b.index)
      const first = sorted[0].index
      const last = sorted[sorted.length - 1].index
      const confirmed = await showConfirm({
        title: t("history.merge.confirmTitle", { count: sorted.length, n: sorted.length }),
        message: t(sorted.length === 2 ? "history.merge.confirmPair" : "history.merge.confirmRange", { first, last }),
        confirmText: t("history.merge.confirm")
      })
      if (!confirmed) return
      // Each displayed pair can span more than one gap: trips dropped by the extent filter still
      // have their points in trackLocations, and every gap across them has to be suppressed.
      const overrides = sorted
        .slice(1)
        .flatMap((trip, i) => gapsBetweenTrips(trackLocations, sorted[i], trip, boundaryOverrides))
      try {
        await NativeLocationService.addBoundaryOverrides(overrides)
        exitSelection()
        await refreshAfterEdit()
      } catch (error) {
        logger.error("[LocationHistory] Trip merge failed:", error)
        showAlert(t("history.merge.failed.title"), t("history.merge.failed.message"), "error")
      }
    } finally {
      editingTripsRef.current = false
    }
  }, [canMerge, selectedTrips, trackLocations, boundaryOverrides, exitSelection, refreshAfterEdit, t])

  const handleDeleteSelected = useCallback(async () => {
    if (selectedTrips.length === 0 || editingTripsRef.current) return
    editingTripsRef.current = true
    try {
      const toTrash = await deletesToTrash()
      const totalPoints = selectedTrips.reduce((n, trip) => n + trip.locationCount, 0)
      const { index } = selectedTrips[0]
      const several = { count: selectedTrips.length, n: selectedTrips.length }
      const confirmed = await showConfirm({
        title:
          selectedTrips.length === 1
            ? toTrash
              ? t("trash.trip.title", { name: t("history.trip", { index }) })
              : t("history.deleteTrip.title", { index })
            : t(toTrash ? "trash.trips.title" : "history.deleteTrips.title", several),
        message: t(toTrash ? "trash.message" : "history.deleteTrips.message", {
          count: totalPoints,
          n: totalPoints.toLocaleString()
        }),
        confirmText: t(toTrash ? "trash.confirm" : "common.delete"),
        destructive: true
      })
      if (!confirmed) return
      const ranges = selectedTrips.map((trip) => ({ start: trip.startTime, end: trip.endTime }))
      try {
        if (toTrash) await ColotaServerService.moveToTrash("trip", ranges)
        else await NativeLocationService.deleteLocationsInRanges(ranges)
        exitSelection()
        await refreshAfterEdit()
      } catch (error) {
        logger.error("[LocationHistory] Trip delete failed:", error)
        showAlert(t("history.delete.failed.title"), t("history.deleteTrips.failed"), "error")
      }
    } finally {
      editingTripsRef.current = false
    }
  }, [selectedTrips, exitSelection, refreshAfterEdit, t])

  const handleMoreSelection = useCallback(async () => {
    const choice = await showChoice({
      title: t("history.selection.title"),
      message: t("history.selection.message", { count: trips.length, n: selected.size, total: trips.length }),
      variant: "info",
      buttons: [
        { text: t("history.selection.all") },
        { text: t("history.selection.clear") },
        { text: t("common.cancel"), style: "secondary" }
      ]
    })
    if (choice === 0) setSelected(new Set(trips.map((trip) => trip.index)))
    else if (choice === 1) exitSelection()
  }, [selected.size, trips, exitSelection, t])

  const toggleTrip = useCallback((index: number) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }, [])

  const enterSelection = useCallback((index: number) => {
    setSelected(new Set([index]))
    setPicked(null)
  }, [])

  // The title carries the count, and a title change is silent for a screen reader.
  useEffect(() => {
    if (selecting) AccessibilityInfo.announceForAccessibility(t("history.selection.count", { n: selected.size }))
    else if (wasSelectingRef.current) AccessibilityInfo.announceForAccessibility(t("history.selection.cleared"))
    wasSelectingRef.current = selecting
  }, [selecting, selected.size, t])

  const hasDay = trackLocations.length > 0
  const showsSheet = hasDay && !selectedPoint
  const listUp = showsSheet && sheet.position === "up"
  // A focus effect, so Back isn't caught here while another screen is on top.
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        if (selecting) exitSelection()
        else if (picked) setPicked(null)
        else if (listUp) setSheetPosition("half")
        else return false
        return true
      })
      return () => subscription.remove()
    }, [selecting, exitSelection, picked, listUp, setSheetPosition])
  )

  const renderExitSelection = useCallback(
    () => (
      <HeaderAction
        icon={X}
        label={t("history.action.exitSelection")}
        onPress={exitSelection}
        testID="exit-selection-btn"
      />
    ),
    [exitSelection, t]
  )

  const renderSelectionActions = useCallback(
    () => (
      <View style={styles.headerRow}>
        <HeaderAction
          icon={Upload}
          label={t("history.action.exportSelected")}
          onPress={handleExportSelected}
          testID="export-selected-btn"
        />
        {selected.size > 1 && (
          <HeaderAction
            icon={Merge}
            label={t("history.merge.title")}
            hint={canMerge ? undefined : t("history.merge.adjacentHint")}
            color={canMerge ? colors.text : colors.textDisabled}
            onPress={handleMergeSelected}
            testID="merge-btn"
          />
        )}
        <HeaderAction
          icon={Trash2}
          label={t("history.action.deleteTrips")}
          color={colors.error}
          onPress={handleDeleteSelected}
          testID="delete-trips-btn"
        />
        <HeaderAction
          icon={EllipsisVertical}
          label={t("history.action.more")}
          onPress={handleMoreSelection}
          testID="more-btn"
        />
      </View>
    ),
    [
      t,
      colors,
      canMerge,
      selected.size,
      handleExportSelected,
      handleMergeSelected,
      handleDeleteSelected,
      handleMoreSelection
    ]
  )

  const renderDayActions = useCallback(
    () => (
      <View style={styles.headerRow}>
        {trips.length > 0 && (
          <HeaderAction
            icon={Upload}
            label={t("history.exportDay")}
            onPress={handleExportDay}
            testID="export-day-btn"
          />
        )}
        <HeaderAction
          icon={ChartNoAxesColumn}
          label={t("history.action.summary")}
          onPress={() => navigation.navigate("Location Summary")}
          testID="summary-btn"
        />
      </View>
    ),
    [trips.length, handleExportDay, navigation, t]
  )

  const renderDay = useCallback(
    () => (
      <DayHeader
        date={mapDate}
        onPrevious={() => stepDay(-1)}
        onNext={() => stepDay(1)}
        onOpenPicker={() => setPickerOpen(true)}
        nextDisabled={isToday}
      />
    ),
    [mapDate, stepDay, isToday]
  )

  useLayoutEffect(() => {
    if (selecting) {
      navigation.setOptions({
        headerLeft: renderExitSelection,
        headerTitle: t("history.selection.count", { n: selected.size }),
        headerStyle: { backgroundColor: colors.card },
        headerRight: renderSelectionActions
      })
      return
    }
    navigation.setOptions({
      headerLeft: undefined,
      headerTitle: renderDay,
      headerStyle: undefined,
      headerRight: renderDayActions
    })
  }, [
    navigation,
    colors,
    selecting,
    selected.size,
    renderExitSelection,
    renderSelectionActions,
    renderDay,
    renderDayActions,
    t
  ])

  const handlePointDelete = useCallback(
    async (id: number) => {
      if (deletingPointRef.current) return
      deletingPointRef.current = true
      try {
        const timestamp = trackLocations.find((l) => l.id === id)?.timestamp
        const time = timestamp ? formatTime(timestamp, true) : null
        // The trash names a point by its second.
        const second = timestamp && (await deletesToTrash()) ? timestamp : null
        const confirmed = await showConfirm(
          second
            ? {
                title: t("trash.point.title", { time }),
                message: t("trash.message", { count: 1, n: 1 }),
                confirmText: t("trash.confirm"),
                destructive: true
              }
            : {
                title: time ? t("history.deletePoint.titleAt", { time }) : t("history.deletePoint.title"),
                message: t("history.deletePoint.message"),
                confirmText: t("common.delete"),
                destructive: true
              }
        )
        if (!confirmed) return
        if (second) await ColotaServerService.moveToTrash("point", [{ start: second, end: second }])
        else await NativeLocationService.deleteLocationsByIds([id])
        await refreshAfterEdit()
      } catch (error) {
        logger.error("[LocationHistory] Point delete failed:", error)
        showAlert(t("history.delete.failed.title"), t("history.deletePoint.failed"), "error")
      } finally {
        deletingPointRef.current = false
      }
    },
    [trackLocations, refreshAfterEdit, t]
  )

  const handlePointNoteChange = useCallback(
    async (id: number, note: string | null) => {
      try {
        await NativeLocationService.updateLocationNote(id, note)
        setNoteOverrides((prev) => ({ ...prev, [id]: note ?? undefined }))
      } catch (error) {
        logger.error("[LocationHistory] Note update failed:", error)
        showAlert(t("history.note.failed.title"), t("history.note.failed.message"), "error")
      }
    },
    [t]
  )

  const showOnMap = useCallback(() => {
    setSheetPosition("half")
    setFitVersion((v) => v + 1)
  }, [setSheetPosition])

  const pick = useCallback(
    (kind: Picked["kind"], id: number | null) => {
      const at = kind === "trip" ? trips.find(({ index }) => index === id)?.startTime : id
      setPicked(at == null ? null : { kind, id: at })
      if (at == null) return
      // Half open shows both the opened row and the map.
      if (kind !== "point") showOnMap()
    },
    [trips, showOnMap]
  )
  const selectPoint = useCallback((id: number | null) => pick("point", id), [pick])
  // While trips are selected, a tap on the map only adds or removes a trip.
  const focusTrip = useCallback(
    (index: number | null) => {
      if (!selecting) pick("trip", index)
      else if (index !== null) toggleTrip(index)
    },
    [selecting, toggleTrip, pick]
  )
  const pickStay = useCallback(
    (key: number | null) => {
      if (!selecting) pick("stay", key)
    },
    [selecting, pick]
  )

  const pickInList = (kind: Picked["kind"], id: number | null) => {
    pick(kind, id)
    // A second press on a row clears the pick and shows the whole day.
    if (id === null) showOnMap()
  }

  // Set by the points page. The day reloads on return, which fits the map to the point.
  const pointId = route?.params?.pointId
  useEffect(() => {
    if (pointId == null) return
    selectPoint(pointId)
    setSheetPosition("half")
    navigation.setParams({ pointId: undefined })
  }, [pointId, selectPoint, setSheetPosition, navigation])

  const stayActions = (stay: Stay) => {
    if (!places) return {}
    const atStay = { latitude: stay.latitude, longitude: stay.longitude }
    const { place } = stay
    if (!place) {
      return {
        onName: async () => {
          const zones = await NativeLocationService.getGeofences()
          navigation.navigate("Place Editor", placeFromZone(stay, zones) ?? atStay)
        }
      }
    }
    return {
      onEdit: () => navigation.navigate("Place Editor", { placeId: place.id }),
      onNewPlace: newPlaceTakes(stay, place) ? () => navigation.navigate("Place Editor", atStay) : undefined
    }
  }

  const openPoints = useCallback(
    () =>
      navigation.navigate("Points", {
        date: mapDate.getTime(),
        locations: withNotes(trackLocations)
      }),
    [navigation, mapDate, withNotes, trackLocations]
  )

  const edgeStart = space.lg + insets.left
  const edgeEnd = space.lg + insets.right
  // While another day loads, the old one is still shown.
  const shownDate = new Date((trackLocations[0]?.timestamp ?? 0) * 1000)
  const dockCovered = space.lg + dockHeight
  const controlsBottom = (showsSheet ? sheet.covered : dockCovered) + space.sm
  // The point's card replaces the sheet, but the padding stays so the map doesn't move, unless the card is taller.
  const mapCovered = hasDay ? Math.max(sheet.covered, selectedPoint ? dockCovered : 0) : dockCovered
  // Room for a stay's name under its ring, capped so a low window keeps enough map.
  const nameRoom = Math.min(space.xxl, (sheet.heights.up - mapCovered) / 8)
  const cameraPadding = useMemo(
    () => ({
      top: space.lg,
      bottom: mapCovered + space.lg + nameRoom,
      left: edgeStart,
      right: edgeEnd + size.iconColumn + space.lg
    }),
    [mapCovered, nameRoom, edgeStart, edgeEnd]
  )

  const empty = emptyDayVariant({ isToday, tracking, longDate: dayLongDate(mapDate), hasLastDay: lastDay !== null })
  const dockEmptyAction =
    empty.action === "lastDay" && lastDay
      ? {
          icon: RotateCcwClock,
          label: t("history.lastDay"),
          sub: lastDaySub(lastDay),
          onPress: () => changeDay(dateFromKey(lastDay.day))
        }
      : empty.action === "dashboard"
        ? {
            icon: CirclePause,
            label: t("history.openDashboard"),
            sub: t("history.trackingOff"),
            onPress: () => navigation.popTo("Dashboard")
          }
        : undefined

  let dockContent: DockContent | undefined
  if (selectedPoint?.id != null) {
    const { id } = selectedPoint
    dockContent = {
      kind: "point",
      point: selectedPoint,
      note: id in noteOverrides ? noteOverrides[id] : selectedPoint.note,
      hasEndpoint,
      onDelete: () => handlePointDelete(id),
      onClose: () => selectPoint(null),
      onSaveNote: (note) => handlePointNoteChange(id, note)
    }
  } else if (!hasDay && !loading) {
    dockContent = { kind: "empty", title: empty.title, hint: empty.hint, action: dockEmptyAction }
  }

  return (
    <Container>
      <DayPickerModal
        visible={pickerOpen}
        date={mapDate}
        onSelect={changeDay}
        onRequestClose={() => setPickerOpen(false)}
        daysWithData={daysWithData}
        dayStats={monthStats}
        onMonthChange={fetchDaysWithData}
        onPrefetchMonth={prefetchMonth}
      />

      <View
        style={styles.content}
        onLayout={(e) => sheet.setRoom(e.nativeEvent.layout.height)}
        testID="history-content"
      >
        <View style={styles.content} importantForAccessibility={listUp ? "no-hide-descendants" : "auto"}>
          <TrackMap
            locations={trackLocations}
            colors={colors}
            noteOverrides={noteOverrides}
            trips={trips}
            trackColor={colors.primary}
            fitVersion={fitVersion}
            selectedPointId={selectedPoint?.id ?? null}
            onSelectPoint={selectPoint}
            focusedTripIndex={focusedTrip?.index ?? null}
            onFocusTrip={focusTrip}
            selectedTrips={selected}
            stays={stays}
            pickedStayKey={pickedStay?.key ?? null}
            onPickStay={pickStay}
            cameraPadding={cameraPadding}
            controlsBottom={controlsBottom}
            controlsEnd={edgeEnd}
          />
        </View>
        {showsSheet && sheet.ready && (
          <DaySheet
            key={dayKey(shownDate)}
            sheet={sheet}
            date={shownDate}
            trips={trips.length}
            distance={dayDistanceMeters}
            points={trackLocations.length}
            onOpenPoints={openPoints}
            busy={loading}
            entries={timeline}
            openKey={focusedTrip ? tripRowKey(focusedTrip.index) : pickedStay ? stayRowKey(pickedStay.key) : null}
            onFocusTrip={(index) => pickInList("trip", index)}
            onPickStay={(key) => pickInList("stay", key)}
            onOpenTrip={openTrip}
            stayActions={stayActions}
            selected={selected}
            onToggle={toggleTrip}
            onEnterSelection={enterSelection}
          />
        )}
        {dockContent && (
          <InspectorDock
            content={dockContent}
            left={edgeStart}
            right={edgeEnd}
            maxHeight={windowHeight / 2}
            onLayout={(e) => setDockHeight(e.nativeEvent.layout.height)}
          />
        )}
        {showSpinner && (
          <View style={[styles.spinner, { bottom: mapCovered }]} pointerEvents="none" testID="day-loading">
            <SpinningLoader size={size.icon.lg} color={colors.primary} />
          </View>
        )}
      </View>
      <ExportFormatDialog
        visible={exportRequest !== null}
        title={exportRequest?.title ?? ""}
        message={exportRequest?.message ?? ""}
        onSelect={settleExport}
        onRequestClose={() => settleExport(null)}
      />
    </Container>
  )
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: "row"
  },
  content: {
    flex: 1
  },
  spinner: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    alignItems: "center",
    justifyContent: "center"
  }
})
