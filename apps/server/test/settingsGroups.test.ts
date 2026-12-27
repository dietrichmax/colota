import assert from "node:assert/strict"
import { test } from "node:test"
import { SETTINGS_TABS } from "../web/src/utils/route.ts"
import { settingsGroups } from "../web/src/utils/settingsGroups.ts"

const tabsOf = (admin: boolean) => settingsGroups(admin).flatMap(({ tabs }) => tabs)

test("an admin finds every section in the list once, so none is reachable only by its address", () => {
  assert.deepEqual(tabsOf(true).sort(), [...SETTINGS_TABS].sort())
})

test("a user without the admin role sees no section that only an admin can use", () => {
  const admins = tabsOf(true).filter((tab) => !tabsOf(false).includes(tab))
  assert.deepEqual(admins, ["users", "map", "backups", "updates"])
})
