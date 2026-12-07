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
  failure: "refused" | "retry" | "rate_limited" | "other_keys" | null
  httpStatus: number | null
  held: Record<string, number>
}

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

  /** Whether the paired account has keys from another phone. Rejects like `pair`, or with `E_ACCOUNT`. */
  static async accountHasKeys(): Promise<boolean> {
    this.ensureModule()
    return ColotaServerModule.accountHasKeys()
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
   * Whether the server holds the recovery key wrapped with the password, false until this phone stores it and again
   * after a password reset; null before the server took the card. Rejects like `accountHasKeys`.
   */
  static async hasWrappedKey(): Promise<boolean | null> {
    this.ensureModule()
    return ColotaServerModule.hasWrappedKey()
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
   * The name of the browser waiting on unlock request `id`, null when its session has none, once the server hands over
   * the key `key` names. Rejects like `pair` (`E_REFUSED` 404 for a code that is gone), or with `E_ACCOUNT`.
   */
  static async readUnlockRequest(id: string, key: string): Promise<string | null> {
    this.ensureModule()
    return ColotaServerModule.readUnlockRequest(id, key)
  }

  /**
   * Asks for the screen lock with `title`, then sends the browser of unlock request `id` the recovery key. Rejects like
   * `createAccount` for the unlock, like `pair` for the server's answer (`E_REFUSED` 404 for a code that is gone) and
   * with `E_ACCOUNT` for words that are not the account's or a key the code doesn't name.
   */
  static async unlockBrowser(id: string, key: string, title: string): Promise<void> {
    this.ensureModule()
    return ColotaServerModule.unlockBrowser(id, key, title)
  }

  /**
   * Whether the server removed this phone or another phone took over the account. Rejects like `pair`, or with
   * `E_ACCOUNT`, so no network or a rate limit never reads as removed.
   */
  static async isRemoved(): Promise<boolean> {
    this.ensureModule()
    return ColotaServerModule.isRemoved()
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
   * Asks for the screen lock with `title`, then takes over the paired account with the recovery words in `text`.
   * Rejects with `E_WORDS` for invalid words, like `createAccount` for the unlock, like `pair` for the server's answer
   * (`E_REFUSED` 400 for another account's words, 404 for an account without keys, 409 while the old phone still
   * uploads), with `E_HISTORY` when the server's history doesn't check out against the words and with `E_ACCOUNT` on
   * any other failure, for example a phone that has an account of its own.
   */
  static async restore(text: string, title: string): Promise<void> {
    this.ensureModule()
    return ColotaServerModule.restore(text, title)
  }
}

export default ColotaServerService
