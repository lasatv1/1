/**
 * Browser-side envelope decryption of a login-protected snapshot (see backend/app/snapshot_crypto.py).
 *
 *   KEK        = PBKDF2-HMAC-SHA256("<username>:<password>", envelope.salt, iterations) -> 256 bits
 *   wrappedKey = iv (12 bytes) || AES-256-GCM(KEK, iv, DEK)
 *   file       = iv (12 bytes) || AES-256-GCM(DEK, iv, gzip(JSON bundle))
 *
 * A wrong username or password fails GCM authentication, so it can never yield garbage.
 */
export interface KdfParams {
  name: 'PBKDF2';
  hash: 'SHA-256';
  iterations: number;
  salt?: string; // base64 (v2 legacy)
}

export interface KeyEnvelope {
  id: string;
  salt: string; // base64
  wrappedKey: string; // base64 (12-byte iv || ciphertext+tag)
}

const b64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
export const bytesToB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
export { b64ToBytes };

export async function userTag(username: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(username));
  return Array.from(new Uint8Array(digest).slice(0, 8))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Derives the raw 32-byte KEK from credentials + salt. */
export async function deriveKeyBytes(username: string, password: string, kdf: KdfParams, saltB64?: string): Promise<Uint8Array> {
  const salt = saltB64 ?? kdf.salt;
  if (!salt) throw new WrongCredentialsError();
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${username}:${password}`), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: kdf.hash, salt: b64ToBytes(salt), iterations: kdf.iterations },
    material,
    256,
  );
  return new Uint8Array(bits);
}

/** Unwraps the 32-byte DEK for the matching user envelope. */
export async function unwrapDek(
  username: string,
  password: string,
  kdf: KdfParams,
  envelopes: KeyEnvelope[],
): Promise<Uint8Array> {
  const tag = await userTag(username);
  const env = envelopes.find((e) => e.id === tag);
  if (!env) throw new WrongCredentialsError();
  const kekBytes = await deriveKeyBytes(username, password, kdf, env.salt);
  const kek = await crypto.subtle.importKey('raw', new Uint8Array(kekBytes), 'AES-GCM', false, ['decrypt']);
  const wrapped = b64ToBytes(env.wrappedKey);
  try {
    const dek = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: wrapped.slice(0, 12) }, kek, wrapped.slice(12));
    return new Uint8Array(dek);
  } catch {
    throw new WrongCredentialsError();
  }
}

export class WrongCredentialsError extends Error {
  constructor() {
    super('Invalid username or password');
  }
}

export async function decryptSnapshot<T>(keyBytes: Uint8Array, blob: ArrayBuffer): Promise<T> {
  const key = await crypto.subtle.importKey('raw', new Uint8Array(keyBytes), 'AES-GCM', false, ['decrypt']);
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(blob, 0, 12) }, key, new Uint8Array(blob, 12));
  } catch {
    throw new WrongCredentialsError();
  }
  const stream = new Blob([plaintext]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text()) as T;
}
