/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { readList, SignedOut } from "../api.ts"
import { blockKeyOf } from "../history/keys.ts"
import { type AnyList, changeList, type ListKind, openList } from "../utils/sealedList.ts"

/**
 * One of the account's sealed lists, read once per seed: null while it loads or when it can't be read (`failed`), so
 * the history still shows and nothing offers to change a list that may be missing entries. `change` stores an edit and
 * throws when it fails.
 */
export function useSealedList<L extends AnyList>(kind: ListKind<L>, recoveryKey: Uint8Array, onSignedOut: () => void) {
  const blockKey = useMemo(() => blockKeyOf(recoveryKey), [recoveryKey])
  const [list, setList] = useState<L | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let current = true
    Promise.all([blockKey, readList(kind)])
      .then(([key, stored]) => openList(key, kind, stored.sealed))
      .then(
        (list) => {
          if (!current) return
          setList(list)
          setFailed(list === null)
        },
        (error) => {
          if (!current) return
          if (error instanceof SignedOut) onSignedOut()
          else setFailed(true)
        }
      )
    return () => {
      current = false
    }
  }, [blockKey, kind, onSignedOut])

  const change = useCallback(
    async (edit: (list: L) => L) => setList(await changeList(await blockKey, kind, edit)),
    [blockKey, kind]
  )
  return { list, failed, change }
}
