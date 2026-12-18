const encoder = new TextEncoder();
const decoder = new TextDecoder();
export const KDF_ITERATIONS = 600_000;
export interface EncryptedPayload {
  iv: string;
  ciphertext: string;
}

export function encodeBytes(bytes: Uint8Array): string {
  let result = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    result += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(result);
}
export function decodeBytes(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}
export function randomSalt(): string {
  return encodeBytes(crypto.getRandomValues(new Uint8Array(32)));
}
export async function deriveKeyMaterial(
  password: string,
  salt: string,
  iterations = KDF_ITERATIONS,
): Promise<string> {
  if (!Number.isInteger(iterations) || iterations < KDF_ITERATIONS || iterations > 5_000_000)
    throw new Error('Unsupported password derivation settings.');
  const passwordKey = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: decodeBytes(salt), iterations, hash: 'SHA-256' },
    passwordKey,
    256,
  );
  return encodeBytes(new Uint8Array(bits));
}
async function importKey(material: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', decodeBytes(material), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function encryptJson(
  value: unknown,
  material: string,
  associatedData: string,
): Promise<EncryptedPayload> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(associatedData) },
    await importKey(material),
    encoder.encode(JSON.stringify(value)),
  );
  return { iv: encodeBytes(iv), ciphertext: encodeBytes(new Uint8Array(ciphertext)) };
}
export async function decryptJson<T>(
  payload: EncryptedPayload,
  material: string,
  associatedData: string,
): Promise<T> {
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decodeBytes(payload.iv), additionalData: encoder.encode(associatedData) },
    await importKey(material),
    decodeBytes(payload.ciphertext),
  );
  return JSON.parse(decoder.decode(plaintext)) as T;
}
