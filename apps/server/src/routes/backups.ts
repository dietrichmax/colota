/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance, FastifyRequest } from "fastify"
import type { Pool } from "pg"
import { checkPassword, requireAdmin } from "../accounts/accounts.ts"
import type { BackupJobs } from "../backups/backupJobs.ts"
import { listBackups } from "../backups/backupList.ts"
import { BACKUP_EVERY, type BackupSchedule, readSchedule, storeSchedule } from "../backups/backupSchedule.ts"
import { fileError } from "../backups/fileError.ts"
import { inHousehold } from "../db/database.ts"
import { failure } from "../errors.ts"
import { withLoginLimits } from "../http/loginLimits.ts"
import { loginKey } from "../http/schemas.ts"
import { countSessionRead } from "../http/limits.ts"

const startedAt = new Date().toISOString()

export function backupRoutes(app: FastifyInstance, pool: Pool, jobs: BackupJobs) {
  /** Restoring and the schedule decide which backups exist, so a session alone must not change them. */
  async function checkAdminPassword(request: FastifyRequest, password: string) {
    const { user } = request
    requireAdmin(user)
    const checked = await withLoginLimits(pool, request, user.email, () => checkPassword(pool, user, password))
    if (!checked) throw failure(403, "Wrong password")
  }

  app.get("/api/backups", async ({ user }) => {
    requireAdmin(user)
    await countSessionRead(pool, user.id)
    // Before the list, so a backup or restore that has ended lists the file it saved.
    const { dir, backup = null, restore = null, lastFailure = null } = jobs
    const [listed, server] = await Promise.all([
      listBackups(dir).then(
        (files) => ({ files, problem: null }),
        (error) => ({ files: [], problem: fileError(error, undefined, dir).message })
      ),
      inHousehold(pool, user.householdId, async (client) => {
        const schedule = await readSchedule(client)
        const { rows } = await client.query<{ users: number; database: string }>(
          "select (select count(*)::int from users) as users, pg_database_size(current_database()) as database"
        )
        return { ...schedule!, users: rows[0].users, database: Number(rows[0].database) }
      })
    ])
    const { every, weekday, hour, kept, users, database } = server
    return {
      dir,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      every,
      weekday,
      hour,
      kept,
      ...listed,
      lastFailure,
      backup,
      restore,
      server: { users, database, startedAt, memory: process.memoryUsage().rss }
    }
  })

  app.post("/api/backups", async ({ user }, reply) => {
    requireAdmin(user)
    await countSessionRead(pool, user.id)
    if (!jobs.startBackup()) throw failure(409, "A backup is running")
    return reply.code(202).send()
  })

  app.put<{ Body: BackupSchedule & { password: string } }>(
    "/api/backups/schedule",
    {
      schema: {
        body: {
          type: "object",
          required: ["every", "weekday", "hour", "kept", "password"],
          additionalProperties: false,
          properties: {
            every: { enum: BACKUP_EVERY },
            weekday: { type: "integer", minimum: 0, maximum: 6 },
            hour: { type: "integer", minimum: 0, maximum: 23 },
            kept: { type: "integer", minimum: 1, maximum: 365 },
            password: loginKey
          }
        }
      }
    },
    async (request, reply) => {
      const { password, ...schedule } = request.body
      await checkAdminPassword(request, password)
      await storeSchedule(pool, schedule)
      return reply.code(204).send()
    }
  )

  app.post<{ Body: { name: string; password: string } }>(
    "/api/backups/restore",
    {
      schema: {
        body: {
          type: "object",
          required: ["name", "password"],
          additionalProperties: false,
          properties: { name: { type: "string", minLength: 1, maxLength: 255 }, password: loginKey }
        }
      }
    },
    async (request, reply) => {
      const { body } = request
      await checkAdminPassword(request, body.password)
      const files = await listBackups(jobs.dir).catch(() => [])
      // The folder's own name for the file, never the request's, goes into the path.
      const listed = files.find((file) => file.name === body.name && "kind" in file && !file.restoreWith)
      if (!listed) throw failure(404, `There is no backup ${body.name} that this server can read`)
      if (!jobs.startRestore(listed.name)) throw failure(409, "A restore is running")
      return reply.code(202).send()
    }
  )
}
