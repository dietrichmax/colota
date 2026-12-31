/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { LayoutChangeEvent, StyleSheet, View } from "react-native"
import { MapPinOff, type LucideIcon } from "lucide-react-native"
import { useTheme } from "../../../hooks/useTheme"
import { space } from "../../../constants"
import { Divider } from "../../ui/Divider"
import { ListItem } from "../../ui/ListItem"
import { MapDock } from "../../ui/MapDock"
import { StateLine } from "../../ui/StateLine"
import { PointCard, type PointCardProps } from "./PointCard"

export type DockEmptyAction = {
  icon: LucideIcon
  label: string
  sub: string
  onPress: () => void
}

export type DockContent =
  ({ kind: "point" } & PointCardProps) | { kind: "empty"; title: string; hint: string; action?: DockEmptyAction }

type InspectorDockProps = {
  content: DockContent
  left: number
  right: number
  maxHeight: number
  onLayout?: (event: LayoutChangeEvent) => void
}

function DockBody({ content }: { content: DockContent }) {
  const { colors } = useTheme()

  if (content.kind === "point") return <PointCard {...content} />
  const { title, hint, action } = content
  return (
    <>
      <StateLine icon={MapPinOff} iconColor={colors.textSecondary} label={title} caption={hint} testID="dock-empty" />
      {action && (
        <>
          <Divider tight inset />
          <ListItem
            icon={action.icon}
            label={action.label}
            sub={action.sub}
            onPress={action.onPress}
            testID="dock-empty-action"
          />
        </>
      )}
    </>
  )
}

export function InspectorDock({ content, left, right, maxHeight, onLayout }: InspectorDockProps) {
  return (
    <View style={[styles.dock, { left, right }]} onLayout={onLayout} testID="inspector-dock">
      <MapDock maxHeight={maxHeight}>
        <DockBody content={content} />
      </MapDock>
    </View>
  )
}

const styles = StyleSheet.create({
  dock: {
    position: "absolute",
    bottom: space.lg
  }
})
