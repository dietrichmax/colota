/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useEffect, useState } from "react"
import { Linking, StyleSheet, View } from "react-native"
import type { StyleProp, ViewStyle } from "react-native"
import { ExternalLink, Info } from "lucide-react-native"
import { useTheme } from "../../../hooks/useTheme"
import { MAP_STYLE_URL_DARK, MAP_STYLE_URL_LIGHT, size, space } from "../../../constants"
import { MapActionButton } from "./MapActionButton"
import { DialogShell } from "../../ui/DialogShell"
import { Divider } from "../../ui/Divider"
import { ListItem } from "../../ui/ListItem"
import { Button } from "../../ui/Button"
import { t } from "../../../i18n/t"
import { useTranslation } from "../../../i18n/useTranslation"
import type { TranslationKey } from "../../../i18n/options"

interface AttributionLink {
  url: string
  label: string
}

// Used for the default server when its style fetch fails or returns no attribution. Must cover
// anything legally required for the default tile sources (OSM ODbL,
// OpenMapTiles CC-BY) so attribution is never silently hidden.
const FALLBACK_ATTRIBUTION_LINKS: AttributionLink[] = [
  { url: "https://www.openstreetmap.org/copyright", label: "© OpenStreetMap contributors" },
  { url: "https://openmaptiles.org", label: "© OpenMapTiles" },
  { url: "https://openfreemap.org", label: "OpenFreeMap" },
  { url: "https://maps.mxd.codes", label: "maps.mxd.codes" }
]

/** What each known source contributes; a custom tile server's own credits show without a role. */
const ATTRIBUTION_ROLES: Record<string, TranslationKey> = {
  "openstreetmap.org": "map.role.osm",
  "openmaptiles.org": "map.role.omt",
  "openfreemap.org": "map.role.ofm",
  "maps.mxd.codes": "map.role.mxd"
}

/** The credits come from the style JSON, so key on the host itself and not on a link that names one. */
function attributionHost(url: string): string {
  return url
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .split(/[/?#]/)[0]
    .replace(/^[^@]*@/, "")
    .split(":")[0]
    .toLowerCase()
}

export function attributionRole(url: string): string | undefined {
  const host = attributionHost(url)
  const known = Object.keys(ATTRIBUTION_ROLES).find((name) => host === name || host.endsWith(`.${name}`))
  return known ? t(ATTRIBUTION_ROLES[known]) : undefined
}

function parseAttributionLinks(htmls: string[]): AttributionLink[] {
  const seen = new Set<string>()
  const links: AttributionLink[] = []
  const anchorRe = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([^<]+)<\/a>/gi
  for (const html of htmls) {
    for (const match of html.matchAll(anchorRe)) {
      const url = match[1]
      const label = match[2]
        .replace(/&copy;/g, "©")
        .replace(/&amp;/g, "&")
        .trim()
      if (!label || seen.has(url)) continue
      seen.add(url)
      links.push({ url, label })
    }
  }
  return links
}

/** MapLibre reads a source's credits from the style first, then from the TileJSON its url names. */
async function sourceAttributions(sources: unknown, signal: AbortSignal): Promise<string[]> {
  if (!sources || typeof sources !== "object") return []
  const found = await Promise.all(
    Object.values(sources as Record<string, { attribution?: unknown; url?: unknown }>).map(async (src) => {
      if (typeof src?.attribution === "string") return src.attribution
      if (typeof src?.url !== "string" || !/^https?:/i.test(src.url)) return null
      const tileJson = await fetch(src.url, { signal })
        .then((r) => r.json())
        .catch((err) => {
          if (err?.name === "AbortError") throw err
          return null
        })
      return typeof tileJson?.attribution === "string" ? tileJson.attribution : null
    })
  )
  return found.filter((html): html is string => html !== null)
}

/** The default list names the default server's sources, so a custom server is credited by its own host. */
function fallbackAttribution(styleUrl: string): AttributionLink[] {
  if (styleUrl === MAP_STYLE_URL_LIGHT || styleUrl === MAP_STYLE_URL_DARK) return FALLBACK_ATTRIBUTION_LINKS
  const scheme = styleUrl.match(/^https?:\/\//i)?.[0]
  if (!scheme) return []
  const authority = styleUrl.slice(scheme.length).split(/[/?#]/)[0]
  const host = authority.slice(authority.lastIndexOf("@") + 1)
  return host ? [{ url: scheme + host, label: attributionHost(host) }] : []
}

interface Props {
  styleUrl: string
  style?: StyleProp<ViewStyle>
}

/** The credits disc over a map and the dialog it opens, read from the style the map draws. */
export function MapAttribution({ styleUrl, style }: Props) {
  const { colors } = useTheme()
  useTranslation()
  const [links, setLinks] = useState(() => fallbackAttribution(styleUrl))
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const fallback = fallbackAttribution(styleUrl)
    if (!/^https?:/i.test(styleUrl)) {
      setLinks(fallback)
      return
    }
    const controller = new AbortController()
    fetch(styleUrl, { signal: controller.signal })
      .then((r) => r.json())
      .then(async (loadedStyle: { sources?: unknown }) => {
        const credits = parseAttributionLinks(await sourceAttributions(loadedStyle?.sources, controller.signal))
        if (controller.signal.aborted) return
        setLinks(credits.length > 0 ? credits : fallback)
      })
      .catch((err) => {
        if (err?.name === "AbortError") return
        setLinks(fallback)
      })
    return () => controller.abort()
  }, [styleUrl])

  if (links.length === 0) return null

  return (
    <>
      <MapActionButton
        onPress={() => setOpen(true)}
        style={style}
        accessibilityRole="button"
        accessibilityLabel={t("map.showAttribution")}
      >
        <Info size={size.icon.md} color={colors.textLight} />
      </MapActionButton>

      <DialogShell
        visible={open}
        title={t("map.credits")}
        onRequestClose={() => setOpen(false)}
        footer={<Button title={t("common.close")} variant="ghost" onPress={() => setOpen(false)} />}
      >
        <View style={styles.rows}>
          {links.map((link, i) => (
            <React.Fragment key={link.url}>
              {i > 0 && <Divider tight />}
              <ListItem
                label={link.label}
                sub={attributionRole(link.url)}
                trailingIcon={ExternalLink}
                accessibilityRole="link"
                onPress={() => Linking.openURL(link.url)}
              />
            </React.Fragment>
          ))}
        </View>
      </DialogShell>
    </>
  )
}

const styles = StyleSheet.create({
  // A row cancels a card's lg inset; the dialog pads xl, so the rows step out the remaining sm to reach its edge.
  rows: {
    marginHorizontal: -space.sm
  }
})
