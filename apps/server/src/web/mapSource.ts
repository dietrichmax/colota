/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { randomUUID } from "node:crypto"
import type { Pool } from "pg"
import type { BackupJobs } from "../backups/backupJobs.ts"

/** `elevation` lets browsers load elevation data from maps.mxd.codes beside it, which else none would contact. */
export type Basemap = { style: string; dark: string | null; attribution: string; elevation: boolean }

/** A map a browser can show in place of the basemap: raster tiles, or a MapLibre style, which ignores the zooms. */
export type LayerFields = {
  type: "raster" | "style"
  name: string
  url: string
  attribution: string
  minZoom: number
  maxZoom: number
}
export type MapLayer = LayerFields & { id: string }

/** What admins set for everyone on the server; without a `map` of theirs maps.mxd.codes is the basemap. */
export type MapSource = { map: Basemap | null; layers: MapLayer[] }

// Each layer's host goes into the page's CSP header, which proxies refuse once it grows past a few kilobytes.
const MAX_LAYERS = 20

const columnsOf = ({ type, name, url, attribution, minZoom, maxZoom }: LayerFields) => [
  type,
  name,
  url,
  attribution,
  minZoom,
  maxZoom
]

async function readMapSource(pool: Pool): Promise<MapSource> {
  const { rows } = await pool.query<Basemap>(
    "select map_style as style, map_style_dark as dark, map_attribution as attribution, map_elevation as elevation from setup"
  )
  const { rows: layers } = await pool.query<MapLayer>(
    `select id, type, name, url, attribution, min_zoom as "minZoom", max_zoom as "maxZoom"
     from map_layers order by created_at, id`
  )
  return { map: rows[0]?.style ? rows[0] : null, layers }
}

/**
 * The stored maps, read once and again after each restore, which brings back another `setup`. Every page load asks
 * for them, and a running restore holds the tables, so meanwhile the page keeps the maps from before.
 */
export class MapSources {
  private readonly pool: Pool
  private readonly jobs: BackupJobs
  private read: { source: Promise<MapSource>; after: BackupJobs["restore"] } | undefined

  constructor(pool: Pool, jobs: BackupJobs) {
    this.pool = pool
    this.jobs = jobs
  }

  current(): Promise<MapSource> {
    const { restore } = this.jobs
    if (this.read && (this.read.after === restore || restore?.state === "running")) return this.read.source
    return this.readAgain()
  }

  // The writes don't wait for the read after them: were it to fail, a stored map would pass for not stored.
  async storeBasemap(map: Basemap | null) {
    await this.pool.query(
      "update setup set map_style = $1, map_style_dark = $2, map_attribution = $3, map_elevation = $4",
      [map?.style ?? null, map?.dark ?? null, map?.attribution ?? null, map?.elevation ?? false]
    )
    this.readAgain()
  }

  /** False when the server has as many layers as it takes. */
  async addLayer(layer: LayerFields): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `insert into map_layers (id, type, name, url, attribution, min_zoom, max_zoom)
       select $1, $2, $3, $4, $5, $6, $7 where (select count(*) from map_layers) < $8`,
      [randomUUID(), ...columnsOf(layer), MAX_LAYERS]
    )
    this.readAgain()
    return rowCount === 1
  }

  /** False when no layer has this id. */
  async changeLayer(id: string, layer: LayerFields): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `update map_layers set type = $2, name = $3, url = $4, attribution = $5, min_zoom = $6, max_zoom = $7
       where id = $1`,
      [id, ...columnsOf(layer)]
    )
    this.readAgain()
    return rowCount === 1
  }

  async removeLayer(id: string) {
    await this.pool.query("delete from map_layers where id = $1", [id])
    this.readAgain()
  }

  private readAgain(): Promise<MapSource> {
    const read = { source: readMapSource(this.pool), after: this.jobs.restore }
    // The next request reads again.
    read.source.catch(() => {
      if (this.read === read) this.read = undefined
    })
    this.read = read
    return read.source
  }
}
