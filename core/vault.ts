import Dexie, { type Table } from 'dexie';
import { browser } from 'wxt/browser';
import { newVault, categories } from './catalog';
import {
  decryptJson,
  deriveKeyMaterial,
  encryptJson,
  KDF_ITERATIONS,
  randomSalt,
  type EncryptedPayload,
} from './crypto';
import type { VaultData, VaultStatus } from './types';

interface VaultRow extends EncryptedPayload {
  id: 'vault';
  schema: 1;
  revision: number;
  salt: string;
  iterations: number;
}
interface Session {
  material: string;
  expiresAt: number;
  salt: string;
}
export interface VaultSnapshot {
  data: VaultData;
  revision: number;
}
const SESSION_KEY = 'intellifill-unlock-session';
const DEVICE_KEY = 'intellifill-device-key';
const LOCK_ALARM = 'intellifill-lock';
class VaultDatabase extends Dexie {
  records!: Table<VaultRow, string>;
  constructor() {
    super('intellifill-vault');
    this.version(1).stores({ records: 'id' });
  }
}
const db = new VaultDatabase();
const aad = (row: Pick<VaultRow, 'schema' | 'revision' | 'salt' | 'iterations'>) =>
  `intellifill:${row.schema}:${row.revision}:${row.salt}:${row.iterations}`;

function unifyProfiles(data: VaultData): void {
  // Older builds pinned learned variants to the profile, which outranked the main value everywhere.
  // There is a single profile, so profile pinning only skews ranking.
  for (const entry of data.entries) {
    entry.profileIds = [];
    if (/\(learned\)$/.test(entry.label) && !entry.tags.includes('learned')) {
      entry.tags.push('learned');
      entry.isDefault = false;
    }
  }
  const active = data.profiles.find((profile) => profile.id === data.activeProfileId)!;
  if (data.profiles.length === 1 && active.name === 'My information') return;
  active.name = 'My information';
  active.preferredEntryIds = [...new Set(data.profiles.flatMap((profile) => profile.preferredEntryIds))];
  active.documentIds = [...new Set(data.profiles.flatMap((profile) => profile.documentIds))];
  data.entries.forEach((entry) => {
    entry.profileIds = [];
  });
  data.applications.forEach((application) => {
    application.profileId = active.id;
  });
  const mappingByField = new Map<string, VaultData['mappings'][number]>();
  for (const mapping of [...data.mappings].sort((a, b) => a.confirmedAt - b.confirmedAt)) {
    mapping.profileId = active.id;
    mappingByField.set(JSON.stringify([mapping.origin, mapping.signature]), mapping);
  }
  data.mappings = [...mappingByField.values()];
  data.profiles = [active];
}
export function validateVault(data: VaultData): void {
  if (
    !data ||
    data.version !== 1 ||
    !Array.isArray(data.entries) ||
    !Array.isArray(data.profiles) ||
    !Array.isArray(data.mappings) ||
    !Array.isArray(data.documents) ||
    !Array.isArray(data.applications) ||
    !data.settings
  )
    throw new Error('Invalid or unsupported vault format.');
  if (!data.profiles.some((profile) => profile.id === data.activeProfileId))
    throw new Error('Choose a valid active profile.');
  if (
    data.settings.timeoutMinutes < 1 ||
    data.settings.timeoutMinutes > 120 ||
    !Number.isFinite(data.settings.timeoutMinutes)
  )
    throw new Error('Choose a lock timeout between 1 and 120 minutes.');
  if (
    !Number.isFinite(data.settings.mediumThreshold) ||
    !Number.isFinite(data.settings.highThreshold) ||
    data.settings.mediumThreshold < 0 ||
    data.settings.highThreshold > 100 ||
    data.settings.mediumThreshold >= data.settings.highThreshold
  )
    throw new Error('Invalid confidence thresholds.');
  for (const entry of data.entries) {
    if (
      !entry.id ||
      !Object.hasOwn(categories, entry.category) ||
      !entry.label.trim() ||
      !entry.values ||
      Object.values(entry.values).some((value) => typeof value !== 'string')
    )
      throw new Error('Invalid vault entry.');
    if (
      entry.category === 'payment' &&
      Object.values(entry.values).some((value) => value.replace(/\D/g, '').length > 4)
    )
      throw new Error('Use a masked card reference with up to four visible digits.');
    if (
      /(?:\b(?:cvv|cvc|otp|pin)\b|one[ -]?time[ -]?(?:code|password)|security code)/i.test(
        [entry.label, ...entry.aliases, ...Object.keys(entry.values)].join(' '),
      )
    )
      throw new Error('The vault cannot store CVVs, PINs or one-time codes.');
  }
}
async function sessionFor(row: VaultRow): Promise<Session | null> {
  const device = (await browser.storage.local.get(DEVICE_KEY))[DEVICE_KEY] as Session | undefined;
  if (device?.salt === row.salt) return device;
  const session = (await browser.storage.session.get(SESSION_KEY))[SESSION_KEY] as Session | undefined;
  if (session?.salt === row.salt) {
    await setSession(row, session.material, 0);
    return { ...session, expiresAt: Number.MAX_SAFE_INTEGER };
  }
  return null;
}
async function setSession(row: VaultRow, material: string, _timeoutMinutes: number): Promise<void> {
  await browser.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  await browser.storage.local.set({
    [DEVICE_KEY]: { material, salt: row.salt, expiresAt: Number.MAX_SAFE_INTEGER } satisfies Session,
  });
  await browser.alarms.clear(LOCK_ALARM);
}
export async function lockVault(): Promise<void> {
  await browser.storage.session.remove(SESSION_KEY);
  await browser.alarms.clear(LOCK_ALARM);
}
export async function expireVault(): Promise<void> {
  const row = await db.records.get('vault');
  if (row) await sessionFor(row);
}
export async function vaultStatus(): Promise<VaultStatus> {
  const row = await db.records.get('vault');
  return { exists: !!row, unlocked: !!row && !!(await sessionFor(row)), revision: row?.revision };
}
export async function createVault(_password: string): Promise<VaultSnapshot> {
  if (await db.records.get('vault')) throw new Error('A vault already exists.');
  const data = newVault();
  const metadata = {
    id: 'vault' as const,
    schema: 1 as const,
    revision: 1,
    salt: randomSalt(),
    iterations: KDF_ITERATIONS,
  };
  const material = randomSalt();
  const row = { ...metadata, ...(await encryptJson(data, material, aad(metadata))) };
  await setSession(row, material, data.settings.timeoutMinutes);
  await db.records.add(row);
  return { data, revision: row.revision };
}
export async function unlockVault(password: string): Promise<VaultSnapshot> {
  const row = await db.records.get('vault');
  if (!row) throw new Error('Create a vault first.');
  const material = await deriveKeyMaterial(password, row.salt, row.iterations);
  let data: VaultData;
  try {
    data = await decryptJson<VaultData>(row, material, aad(row));
    validateVault(data);
    unifyProfiles(data);
  } catch {
    throw new Error('Incorrect password or damaged vault.');
  }
  await setSession(row, material, data.settings.timeoutMinutes);
  return { data, revision: row.revision };
}
export async function readVault(refresh = true): Promise<VaultSnapshot> {
  const row = await db.records.get('vault');
  const session = row && (await sessionFor(row));
  if (!row || !session) throw new Error('Unlock your vault first.');
  const data = await decryptJson<VaultData>(row, session.material, aad(row));
  validateVault(data);
  unifyProfiles(data);
  if (refresh) await setSession(row, session.material, data.settings.timeoutMinutes);
  return { data, revision: row.revision };
}
export async function saveVault(snapshot: VaultSnapshot): Promise<VaultSnapshot> {
  validateVault(snapshot.data);
  unifyProfiles(snapshot.data);
  const row = await db.records.get('vault');
  const session = row && (await sessionFor(row));
  if (!row || !session) throw new Error('Unlock your vault first.');
  if (row.revision !== snapshot.revision)
    throw new Error('Your vault changed in another window. Reload before saving.');
  const metadata = { ...row, revision: row.revision + 1 };
  const next = { ...metadata, ...(await encryptJson(snapshot.data, session.material, aad(metadata))) };
  await db.records.put(next);
  await setSession(next, session.material, snapshot.data.settings.timeoutMinutes);
  return { data: snapshot.data, revision: next.revision };
}
export async function exportBackup(): Promise<string> {
  const { data } = await readVault();
  return JSON.stringify({ format: 'intellifill-portable-backup', data });
}
export async function restoreBackup(text: string, password: string): Promise<VaultSnapshot> {
  const previous = await db.records.get('vault');
  if (previous && !(await sessionFor(previous)))
    throw new Error('Unlock your existing vault before restoring a backup.');
  const backup = JSON.parse(text) as { format: string; row: VaultRow; data?: VaultData };
  if (backup.format === 'intellifill-portable-backup' && backup.data) {
    const data = backup.data;
    validateVault(data);
    unifyProfiles(data);
    const snapshot = previous ? await readVault() : await createVault('');
    return saveVault({ data, revision: snapshot.revision });
  }
  const row = backup.row;
  if (
    backup.format !== 'intellifill-encrypted-backup' ||
    !row ||
    row.id !== 'vault' ||
    row.schema !== 1 ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1
  )
    throw new Error('Invalid backup file.');
  const material = await deriveKeyMaterial(password, row.salt, row.iterations);
  const data = await decryptJson<VaultData>(row, material, aad(row));
  validateVault(data);
  unifyProfiles(data);
  const metadata = { ...row, revision: Math.max(row.revision, previous?.revision ?? 0) + 1 };
  const restored = { ...metadata, ...(await encryptJson(data, material, aad(metadata))) };
  await db.records.put(restored);
  await setSession(restored, material, data.settings.timeoutMinutes);
  return { data, revision: restored.revision };
}
