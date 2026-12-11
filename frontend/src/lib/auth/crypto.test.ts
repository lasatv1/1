import { describe, expect, it } from 'vitest';
import { bytesToB64, decryptSnapshot, deriveKeyBytes, unwrapDek, userTag, WrongCredentialsError } from './crypto';

async function encryptEnvelopeForTest(payload: unknown, username: string, password: string, iterations = 1000) {
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const dataIv = crypto.getRandomValues(new Uint8Array(12));
  const gzStream = new Blob([JSON.stringify(payload)]).stream().pipeThrough(new CompressionStream('gzip'));
  const gzBytes = new Uint8Array(await new Response(gzStream).arrayBuffer());
  const dekKey = await crypto.subtle.importKey('raw', dek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: dataIv }, dekKey, gzBytes));
  const blob = new Uint8Array(12 + ct.length);
  blob.set(dataIv, 0);
  blob.set(ct, 12);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const saltB64 = bytesToB64(salt);
  const kdf = { name: 'PBKDF2' as const, hash: 'SHA-256' as const, iterations };
  const kekBytes = await deriveKeyBytes(username, password, kdf, saltB64);
  const kekKey = await crypto.subtle.importKey('raw', new Uint8Array(kekBytes), 'AES-GCM', false, ['encrypt']);
  const wrapIv = crypto.getRandomValues(new Uint8Array(12));
  const wrappedCt = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: wrapIv }, kekKey, dek));
  const wrapped = new Uint8Array(12 + wrappedCt.length);
  wrapped.set(wrapIv, 0);
  wrapped.set(wrappedCt, 12);

  return {
    blob: blob.buffer,
    kdf,
    envelopes: [{ id: await userTag(username), salt: saltB64, wrappedKey: bytesToB64(wrapped) }],
  };
}

describe('envelope snapshot crypto', () => {
  it('unwraps DEK and decrypts gzipped JSON bundle', async () => {
    const sample = { ok: true, items: [{ ip: '192.0.2.1' }] };
    const { blob, kdf, envelopes } = await encryptEnvelopeForTest(sample, 'analyst', 'correct-horse-battery-staple');
    const dek = await unwrapDek('analyst', 'correct-horse-battery-staple', kdf, envelopes);
    const out = await decryptSnapshot<typeof sample>(dek, blob);
    expect(out).toEqual(sample);
  });

  it('rejects wrong password or unknown user with WrongCredentialsError', async () => {
    const { kdf, envelopes } = await encryptEnvelopeForTest({ ok: true }, 'analyst', 'secret');
    await expect(unwrapDek('analyst', 'wrong', kdf, envelopes)).rejects.toBeInstanceOf(WrongCredentialsError);
    await expect(unwrapDek('other', 'secret', kdf, envelopes)).rejects.toBeInstanceOf(WrongCredentialsError);
  });
});
