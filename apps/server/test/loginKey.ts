import { createHash } from "node:crypto"

/** Stands in for the browser's login key: base64 of 32 bytes, without the seconds Argon2id takes. */
export const loginKey = (password: string) => createHash("sha256").update(password).digest("base64")
