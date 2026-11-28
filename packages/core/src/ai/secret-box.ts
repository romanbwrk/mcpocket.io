import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto"

/**
 * Encryption at rest for provider API keys (ai-endpoints/02): AES-256-GCM
 * with a key derived from the server secret `MCPOCKET_ENCRYPTION_KEY`.
 *
 * Sealed format: `v1.<iv>.<auth tag>.<ciphertext>` (base64url parts). The
 * `context` (the owning entity's id) is bound as additional authenticated
 * data, so a sealed value copied onto another record does not decrypt.
 * Changing the server secret makes stored keys unreadable: they have to be
 * entered again.
 */

export const ENCRYPTION_KEY_ENV = "MCPOCKET_ENCRYPTION_KEY"
const MIN_SECRET_LENGTH = 16
const VERSION = "v1"

export class EncryptionKeyError extends Error {}

/**
 * The 32-byte key from `MCPOCKET_ENCRYPTION_KEY`; `null` when unset. Throws
 * `EncryptionKeyError` when it is set but shorter than 16 characters.
 */
export function encryptionKeyFromEnv(
  env: Record<string, string | undefined> = process.env
): Buffer | null {
  const secret = env[ENCRYPTION_KEY_ENV]?.trim()
  if (!secret) return null
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new EncryptionKeyError(
      `${ENCRYPTION_KEY_ENV} must be at least ${MIN_SECRET_LENGTH} characters (generate one with \`openssl rand -base64 32\`)`
    )
  }
  return createHash("sha256")
    .update("mcpocket:secret-box:v1\0")
    .update(secret)
    .digest()
}

export function sealSecret(
  plain: string,
  key: Buffer,
  context: string
): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  cipher.setAAD(Buffer.from(context, "utf8"))
  const ciphertext = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ])
  return [
    VERSION,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".")
}

/** Throws `EncryptionKeyError` when the value is malformed or the key / context do not match. */
export function openSecret(
  sealed: string,
  key: Buffer,
  context: string
): string {
  const [version, iv, tag, ciphertext, ...rest] = sealed.split(".")
  if (
    version !== VERSION ||
    !iv ||
    !tag ||
    ciphertext === undefined ||
    rest.length
  ) {
    throw new EncryptionKeyError("Unsupported encrypted value format")
  }
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(iv, "base64url")
    )
    decipher.setAAD(Buffer.from(context, "utf8"))
    decipher.setAuthTag(Buffer.from(tag, "base64url"))
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8")
  } catch {
    throw new EncryptionKeyError(
      `Stored secret cannot be decrypted: was ${ENCRYPTION_KEY_ENV} changed?`
    )
  }
}
