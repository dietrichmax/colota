/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { NativeModules } from "react-native"

const { BackupServiceModule } = NativeModules

type PasswordStrengthScore = 0 | 1 | 2 | 3 | 4

export type PasswordStrengthResult = {
  score: PasswordStrengthScore
  label: string
  bits: number
}

export type BackupSource = {
  uri: string
  displayName: string | null
}

export type BackupManifest = {
  createdAt: string
  appVersion: string
  appBuild: number
  schemaDb: number
}

// Pass as UTF-16 code units so the Kotlin side never builds a non-wipeable String.
// The JS string is still uncleanable; this only narrows the native-heap lifetime.
async function withPasswordCodes<T>(password: string, call: (codes: number[]) => Promise<T>): Promise<T> {
  const codes = new Array<number>(password.length)
  for (let i = 0; i < password.length; i++) codes[i] = password.charCodeAt(i)
  try {
    return await call(codes)
  } finally {
    codes.fill(0)
  }
}

class BackupService {
  private static ensureModule(): void {
    if (!BackupServiceModule) {
      throw new Error("[BackupService] BackupServiceModule not available. Check native linking.")
    }
  }

  static async passwordStrength(password: string): Promise<PasswordStrengthResult> {
    BackupService.ensureModule()
    return withPasswordCodes(password, (codes) => BackupServiceModule.passwordStrength(codes))
  }

  static async pickBackupDestination(): Promise<string | null> {
    BackupService.ensureModule()
    return BackupServiceModule.pickBackupDestination()
  }

  static async pickBackupSource(): Promise<BackupSource | null> {
    BackupService.ensureModule()
    return BackupServiceModule.pickBackupSource()
  }

  static async createBackup(uri: string, password: string): Promise<void> {
    BackupService.ensureModule()
    return withPasswordCodes(password, (codes) => BackupServiceModule.createBackup(uri, codes))
  }

  /** Reads the archive's manifest and nothing else, so a wrong password costs only a retry. */
  static async describeBackup(uri: string, password: string): Promise<BackupManifest> {
    BackupService.ensureModule()
    return withPasswordCodes(password, (codes) => BackupServiceModule.describeBackup(uri, codes))
  }

  static async restoreBackup(uri: string, password: string): Promise<void> {
    BackupService.ensureModule()
    return withPasswordCodes(password, (codes) => BackupServiceModule.restoreBackup(uri, codes))
  }

  // RN reload so all modules re-read state from the restored DB.
  static async applyRestore(): Promise<void> {
    BackupService.ensureModule()
    await BackupServiceModule.applyRestore()
  }
}

export default BackupService
