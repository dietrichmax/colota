import { randomUUID } from "node:crypto"
import pg from "pg"
import { connect } from "../src/db/database.ts"

const adminUrl = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/postgres"

export async function createDatabase() {
  const name = `colota_test_${randomUUID().replaceAll("-", "")}`
  const admin = new pg.Pool({ connectionString: adminUrl })
  await admin.query(`create role ${name} login password '${name}'`)
  await admin.query(`create database ${name} owner ${name}`)

  const url = new URL(adminUrl)
  url.pathname = name
  // Bypasses row-level security.
  const superuser = connect(url.href)
  url.username = name
  url.password = name
  const pool = connect(url.href)

  return {
    name,
    pool,
    superuser,
    url: url.href,
    async drop() {
      await Promise.all([pool.end(), superuser.end()])
      await admin.query(`drop database ${name} with (force)`)
      await admin.query(`drop role ${name}`)
      await admin.end()
    }
  }
}
