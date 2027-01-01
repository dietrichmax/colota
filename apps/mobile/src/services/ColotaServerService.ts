/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { NativeModules } from "react-native"

const { ColotaServerModule } = NativeModules

/** How typed text reads as recovery words: how many words, the ones not on the list and whether they are valid. */
export type WordsCheck = { count: number; unknown: string[]; valid: boolean }

/**
 * How sync stands: when the server last stored a block (Unix seconds), why the last pass stopped (null after one that
 * went through) with the HTTP status it was answered with and how many days each upload result holds.
 */
export type SyncStatus = {
  uploadedAt: number | null
  failure: "refused" | "retry" | "rate_limited" | "other_keys" | "history" | null
  httpStatus: number | null
  held: Record<string, number>
}

/**
 * `removed` when the server removed this phone or another phone took over the account, `outdated` when the server asks
 * for a newer app.
 */
export type PairingState = "paired" | "removed" | "outdated"

/** A running live link; `url` carries its key, so only the one who should see the location gets it. Unix seconds. */
export type LiveLink = { id: string; url: string; createdAt: number; endsAt: number }

export type LiveHours = 1 | 8 | 24

/**
 * The account's places list on the server at `version` and the one this phone synced last at `syncedVersion`, both
 * as JSON and null before the first write.
 */
export type PulledPlaces = { version: number; list: string | null; syncedVersion: number; synced: string | null }

/**
 * The server's map layers as a JSON array, null before this phone read them once, and the ID of the one picked here,
 * null for the basemap.
 */
export type StoredMapLayers = { layers: string | null; picked: string | null }

class ColotaServerService {
  private static ensureModule(): void {
    if (!ColotaServerModule) {
      throw new Error("[ColotaServerService] ColotaServerModule not available. Check native linking.")
    }
  }

  /** The paired server's address, or null while this phone isn't paired. */
  static async getServer(): Promise<string | null> {
    this.ensureModule()
    return ColotaServerModule.getServer()
  }

  /**
   * Rejects with `E_REFUSED` (the status as message), `E_RATE_LIMITED` (the wait in seconds as message when the server
   * gave one), `E_UNTRUSTED` for a certificate this phone doesn't trust, `E_RETRY` without an answer, or `E_PAIR`.
   */
  static async pair(server: string, code: string): Promise<void> {
    this.ensureModule()
    return ColotaServerModule.pair(server, code)
  }

  /** Whether this phone has an account's recovery words. */
  static async hasAccount(): Promise<boolean> {
    this.ensureModule()
    return ColotaServerModule.hasAccount()
  }

  /**
   * Null while the paired account has no keys, else whether the server holds the seed wrapped with the password, so
   * the password alone takes the account over. Rejects like `pair`, or with `E_ACCOUNT`.
   */
  static async accountKeys(): Promise<{ wrappedKey: boolean } | null> {
    this.ensureModule()
    return ColotaServerModule.accountKeys()
  }

  /**
   * Asks for the screen lock with `title`, then creates the account and resolves with its recovery words. Rejects with
   * `E_NO_LOCK`, `E_CANCELLED`, `E_NO_WORDS` or `E_ACCOUNT`.
   */
  static async createAccount(title: string): Promise<string[]> {
    this.ensureModule()
    return ColotaServerModule.createAccount(title)
  }

  /** Asks for the screen lock with `title`, then resolves with the recovery words. Rejects like `createAccount`. */
  static async showWords(title: string): Promise<string[]> {
    this.ensureModule()
    return ColotaServerModule.showWords(title)
  }

  static async checkWords(text: string): Promise<WordsCheck> {
    this.ensureModule()
    return ColotaServerModule.checkWords(text)
  }

  /** How sync stands, or null without an account or while a takeover waits for its switch. */
  static async getStatus(): Promise<SyncStatus | null> {
    this.ensureModule()
    return ColotaServerModule.getStatus()
  }

  /**
   * Starts a sync over any connection and resolves before it ran. The queue of the user's own endpoint stays where it
   * is. Rejects with `E_SYNC`.
   */
  static async syncNow(): Promise<void> {
    this.ensureModule()
    return ColotaServerModule.syncNow()
  }

  /**
   * Moves the points of each range (Unix seconds, both ends included) to the account's trash as an entry of its own,
   * offline too; the next sync tells the server. Resolves with how many points moved or rejects with `E_TRASH`.
   */
  static async moveToTrash(kind: "trip" | "point", ranges: { start: number; end: number }[]): Promise<number> {
    this.ensureModule()
    return ColotaServerModule.moveToTrash(kind, ranges)
  }

  /**
   * Whether the server holds the seed wrapped with the password, false until this phone stores it and again after a
   * password reset; null before the account has keys, which this phone registers with its first sync. Rejects like
   * `accountKeys`.
   */
  static async hasWrappedKey(): Promise<boolean | null> {
    return (await this.accountKeys())?.wrappedKey ?? null
  }

  /**
   * Asks for the screen lock with `title`, then stores the recovery key wrapped with `password`, so a browser reads the
   * history with the password. Rejects like `createAccount` for the unlock and like `pair` for the server's answer:
   * `E_REFUSED` 403 for a wrong password, 409 for one changed meanwhile.
   */
  static async turnOnBrowserReading(password: string, title: string): Promise<void> {
    this.ensureModule()
    return ColotaServerModule.turnOnBrowserReading(password, title)
  }

  /**
   * The name of the browser waiting on unlock request `id`, null when its session has none. Rejects like `pair`
   * (`E_REFUSED` 404 for a code that is gone), or with `E_ACCOUNT`.
   */
  static async readUnlockRequest(id: string): Promise<string | null> {
    this.ensureModule()
    return ColotaServerModule.readUnlockRequest(id)
  }

  /**
   * Asks for the screen lock with `title`, then sends the browser of unlock request `id` the account's seed, sealed
   * under the one-time `key` from its code. Rejects like `createAccount` for the unlock, like `pair` for the server's
   * answer (`E_REFUSED` 404 for a code that is gone) and with `E_ACCOUNT` for a seed that is not the account's or a
   * key that isn't one.
   */
  static async unlockBrowser(id: string, key: string, title: string): Promise<void> {
    this.ensureModule()
    return ColotaServerModule.unlockBrowser(id, key, title)
  }

  /**
   * Keeps a picture of the screen out of Android's Recents while `hide` is set, for the recovery words. Only Android
   * 13 and later can do this, so older versions still show the picture.
   */
  static hideFromRecents(hide: boolean): void {
    this.ensureModule()
    ColotaServerModule.hideFromRecents(hide)
  }

  /**
   * Whether the server still takes this phone, and the email of the account it is paired with, null for a removed
   * phone. Rejects like `pair`, or with `E_ACCOUNT`, so no network or a rate limit never reads as removed.
   */
  static async pairingState(): Promise<{ state: PairingState; email: string | null }> {
    this.ensureModule()
    return ColotaServerModule.pairingState()
  }

  /**
   * Unpairs and deletes this phone's Colota Server keys and recovery words, also when the server can't be reached.
   * Resolves with whether the server confirmed, or rejects with `E_UNPAIR`.
   */
  static async unpair(): Promise<boolean> {
    this.ensureModule()
    return ColotaServerModule.unpair()
  }

  /**
   * A live link that shares the points recorded from now on for `hours`. Rejects like `pair` (`E_REFUSED` 409 while
   * three links run) or with `E_LIVE`.
   */
  static async createLiveLink(hours: LiveHours): Promise<LiveLink> {
    this.ensureModule()
    return ColotaServerModule.createLiveLink(hours)
  }

  /** The running live links, oldest first. Rejects with `E_LIVE`. */
  static async getLiveLinks(): Promise<LiveLink[]> {
    this.ensureModule()
    return ColotaServerModule.getLiveLinks()
  }

  /** Stops sending to live link `id` at once and queues its end on the server. Rejects with `E_LIVE`. */
  static async endLiveLink(id: string): Promise<void> {
    this.ensureModule()
    return ColotaServerModule.endLiveLink(id)
  }

  static async endLiveLinks(): Promise<void> {
    this.ensureModule()
    return ColotaServerModule.endLiveLinks()
  }

  /**
   * Null while this phone doesn't record to the account or the settings keep sync off now. Rejects like `pair` or with
   * `E_PLACES`, also for a list the account's key doesn't open, which nothing may write over.
   */
  static async pullPlaces(): Promise<PulledPlaces | null> {
    this.ensureModule()
    return ColotaServerModule.pullPlaces()
  }

  /**
   * Stores the places JSON `list` on the server's list read at `version` and resolves the new version. Rejects like
   * `pair` (`E_REFUSED` 409 when another writer stored a list since) or with `E_PLACES`.
   */
  static async storePlaces(version: number, list: string): Promise<number> {
    this.ensureModule()
    return ColotaServerModule.storePlaces(version, list)
  }

  /** Keeps `list` as the places list the server holds at `version`. Rejects with `E_PLACES`. */
  static async keepSyncedPlaces(version: number, list: string): Promise<void> {
    this.ensureModule()
    return ColotaServerModule.keepSyncedPlaces(version, list)
  }

  /** The map layers this phone read last, null while it isn't paired. Rejects with `E_LAYERS`. */
  static async getMapLayers(): Promise<StoredMapLayers | null> {
    this.ensureModule()
    return ColotaServerModule.getMapLayers()
  }

  /**
   * Reads the map layers from the server and resolves like `getMapLayers`, also when the server gives no answer or the
   * settings keep sync off now.
   */
  static async refreshMapLayers(): Promise<StoredMapLayers | null> {
    this.ensureModule()
    return ColotaServerModule.refreshMapLayers()
  }

  /** Shows the layer with `id` on this phone, or the basemap for null, and resolves like `getMapLayers`. */
  static async pickMapLayer(id: string | null): Promise<StoredMapLayers | null> {
    this.ensureModule()
    return ColotaServerModule.pickMapLayer(id)
  }

  /**
   * Asks for the screen lock with `title`, then takes over the paired account with `password` and the recovery words
   * in `text`, or with an empty `text` the seed the server holds wrapped with the password. Rejects with `E_WORDS` for
   * invalid words, like `createAccount` for the unlock, like `pair` for the server's answer (`E_REFUSED` 403 for a
   * wrong password, 404 for an account without keys or, without words, without a wrapped seed, 409 for a password
   * changed meanwhile), with `E_WRONG_SEED` when the words or the wrapped seed are not the account's and with
   * `E_ACCOUNT` on any other failure, for example a phone that has an account of its own. Resolves once the phone
   * switched, even when reading the history stops: the next sync goes on with it.
   */
  static async restore(text: string, password: string, title: string): Promise<void> {
    this.ensureModule()
    return ColotaServerModule.restore(text, password, title)
  }
}

export default ColotaServerService
