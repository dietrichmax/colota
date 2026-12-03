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
}

export default ColotaServerService
