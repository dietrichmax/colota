/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

interface Writes<T> {
  create: (item: T) => Promise<unknown>
  update: (item: T & { id: number }) => Promise<unknown>
  remove: (id: number) => Promise<unknown>
}

/** Writes each item over an existing one of its name, so the service keeps its row, and removes the others. */
export async function writeByName<T extends { name: string }>(
  incoming: T[],
  existing: { id?: number; name: string }[],
  { create, update, remove }: Writes<T>
): Promise<void> {
  const idsByName = new Map<string, number[]>()
  for (const { id, name } of existing) {
    if (id !== undefined) idsByName.set(name, [...(idsByName.get(name) ?? []), id])
  }
  for (const item of incoming) {
    const [id, ...others] = idsByName.get(item.name) ?? []
    idsByName.delete(item.name)
    if (id === undefined) await create(item)
    // On, as a created one always is
    else await update({ ...item, id, enabled: true })
    for (const other of others) await remove(other)
  }
}
