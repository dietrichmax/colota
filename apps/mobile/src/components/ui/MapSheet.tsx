/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useEffect, useMemo, useRef, useState } from "react"
import {
  Animated,
  Easing,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type PanResponderGestureState
} from "react-native"
import { radius } from "@colota/shared"
import { useTheme } from "../../hooks/useTheme"
import { MAP_ANIMATION_DURATION_MS, size, space } from "../../constants"
import { useTranslation } from "../../i18n/useTranslation"
import { NEXT_POSITION, settle, type useMapSheet } from "../../hooks/useMapSheet"

// Dp a finger may move during a tap. Must stay below 8, where Android's ScrollView takes over the drag.
const SLOP = 6

// A finger held still this long before release is no flick.
const REST_MS = 80

export type Span = { top: number; bottom: number }

type MapSheetProps = {
  sheet: ReturnType<typeof useMapSheet>
  /** Stays visible when the sheet is down. A press on it moves the sheet, unless the header handles the press. */
  header: React.ReactNode
  /** The part of the content to scroll into view. */
  reveal: Span | null
  children: React.ReactNode
}

/** A bottom sheet over a map. The header drags it, and so does the list when it can't scroll that way. */
export function MapSheet({ sheet, header, reveal, children }: MapSheetProps) {
  const { position, heights, move: onMove, setHeader } = sheet
  const { colors } = useTheme()
  const { t } = useTranslation()
  const rest = heights.up - heights[position]
  const [lowered] = useState(() => new Animated.Value(rest))
  const loweredRef = useRef(rest)
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const scrolledRef = useRef(0)
  const latest = useRef({ position, heights, onMove, reveal })
  latest.current = { position, heights, onMove, reveal }

  useEffect(() => {
    const id = lowered.addListener(({ value }) => {
      loweredRef.current = value
    })
    return () => lowered.removeListener(id)
  }, [lowered])

  const [headerPan, listPan] = useMemo(() => {
    let from = 0
    let movedAt = 0
    const release = (event: GestureResponderEvent, { vy }: PanResponderGestureState) => {
      const { position: current, heights: at, onMove: move } = latest.current
      const speed = event.nativeEvent.timestamp - movedAt > REST_MS ? 0 : -vy
      const next = settle(at.up - loweredRef.current, at, speed)
      if (next === current) glide(lowered, at.up - at[next])
      else move(next)
    }
    const pan = (takes: (dy: number) => boolean, onTaken = release) =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, { dx, dy }) =>
          Math.abs(dy) > SLOP && Math.abs(dy) > Math.abs(dx) && takes(dy),
        onPanResponderGrant: () => {
          lowered.stopAnimation()
          from = loweredRef.current
        },
        onPanResponderMove: (event, { dy }) => {
          const { heights: at } = latest.current
          movedAt = event.nativeEvent.timestamp
          lowered.setValue(Math.min(at.up - at.down, Math.max(0, from + dy)))
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderRelease: release,
        onPanResponderTerminate: onTaken
      }).panHandlers
    return [
      pan(() => true),
      pan(
        (dy) => latest.current.position !== "up" || (dy > 0 && scrolledRef.current <= 0),
        // Android's ScrollView takes over a pull down even at its top, so lower the sheet here.
        (event, gesture) => (latest.current.position === "up" ? latest.current.onMove("half") : release(event, gesture))
      )
    ]
  }, [lowered])

  useEffect(() => glide(lowered, rest), [lowered, rest])

  const scrollTo = (y: number) => scrollRef.current?.scrollTo({ y, animated: true })
  // The list only scrolls when the sheet is up, so go back to its top when the sheet is lowered.
  useEffect(() => {
    if (position !== "up" && !latest.current.reveal) scrollTo(0)
  }, [position])

  const view = (position === "up" ? heights.up : heights.half) - heights.down
  useEffect(() => {
    if (!reveal) return
    const scrolled = scrolledRef.current
    if (reveal.top < scrolled || reveal.bottom - reveal.top > view) scrollTo(reveal.top)
    else if (reveal.bottom > scrolled + view) scrollTo(reveal.bottom - view)
  }, [reveal, view])

  return (
    <Animated.View
      style={[
        styles.sheet,
        position !== "up" && styles.rounded,
        { height: heights.up, backgroundColor: colors.background, transform: [{ translateY: lowered }] }
      ]}
      testID="map-sheet"
    >
      <View {...headerPan} onLayout={(event) => setHeader(event.nativeEvent.layout.height)} testID="sheet-header">
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel={t(`sheet.${NEXT_POSITION[position]}`)}
          onPress={() => onMove(NEXT_POSITION[position])}
          testID="sheet-handle"
        />
        <View style={[styles.bar, { backgroundColor: colors.border }]} pointerEvents="none" />
        {header}
      </View>
      <View {...listPan} style={styles.list}>
        <ScrollView
          ref={scrollRef}
          scrollEnabled={position === "up"}
          onScroll={(event) => {
            scrolledRef.current = event.nativeEvent.contentOffset.y
          }}
          scrollEventThrottle={16}
          contentContainerStyle={{ paddingBottom: space.xxl + (position === "up" ? 0 : heights.up - heights.half) }}
          testID="sheet-list"
        >
          {children}
        </ScrollView>
      </View>
    </Animated.View>
  )
}

function glide(lowered: Animated.Value, toValue: number) {
  Animated.timing(lowered, {
    toValue,
    duration: MAP_ANIMATION_DURATION_MS,
    easing: Easing.out(Easing.cubic),
    useNativeDriver: true
  }).start()
}

const styles = StyleSheet.create({
  sheet: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    overflow: "hidden"
  },
  rounded: {
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg
  },
  bar: {
    alignSelf: "center",
    width: size.touch - space.lg,
    height: space.xs,
    borderRadius: radius.pill,
    marginVertical: space.sm
  },
  list: {
    flex: 1
  }
})
