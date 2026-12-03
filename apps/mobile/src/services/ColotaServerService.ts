/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { NativeModules } from "react-native"

const { ColotaServerModule } = NativeModules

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

  /** Rejects with `E_REFUSED` (the status as message), `E_RATE_LIMITED`, `E_RETRY` without an answer, or `E_PAIR`. */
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
}

export default ColotaServerService
