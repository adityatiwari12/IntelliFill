import { describe, expect, it } from 'vitest';
import { decryptJson, deriveKeyMaterial, encryptJson, randomSalt } from '../core/crypto';

describe('vault encryption', () => {
  it('authenticates the payload and metadata with unique IVs', async () => {
    const salt = randomSalt();
    const key = await deriveKeyMaterial('a strong local password', salt);
    const value = { email: 'private@example.test' };
    const first = await encryptJson(value, key, 'record:1');
    const second = await encryptJson(value, key, 'record:1');
    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toContain(value.email);
    expect(await decryptJson(first, key, 'record:1')).toEqual(value);
    await expect(decryptJson(first, key, 'record:2')).rejects.toThrow();
    const otherKey = await deriveKeyMaterial('different master password', salt);
    await expect(decryptJson(first, otherKey, 'record:1')).rejects.toThrow();
  });
});
