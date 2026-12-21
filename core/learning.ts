import { catalog, categories, newEntry } from './catalog';
import { formatValue, identifyField, normalize, rankCandidates } from './matching';
import { preferredProfileEntry } from './profile';
import type { FieldDescriptor, VaultData, VaultEntry } from './types';

/** How long a just-learned value may be silently corrected by re-editing the same field. */
const CORRECTION_WINDOW_MS = 30 * 60_000;
export const LEARNED_TAG = 'learned';

export function rememberMapping(
  data: VaultData,
  origin: string,
  field: FieldDescriptor,
  entryId: string,
  key: string,
  learnedValue?: string,
): void {
  data.mappings = data.mappings.filter(
    (mapping) =>
      !(
        mapping.origin === origin &&
        mapping.signature === field.signature &&
        mapping.profileId === data.activeProfileId
      ),
  );
  data.mappings.push({
    id: crypto.randomUUID(),
    origin,
    signature: field.signature,
    profileId: data.activeProfileId,
    entryId,
    key,
    version: 1,
    confirmedAt: Date.now(),
    ...(learnedValue === undefined ? {} : { learnedValue }),
  });
}

export interface LearnOutcome {
  /** known: value already stored, only the mapping was remembered. */
  kind: 'known' | 'added' | 'updated';
  label: string;
}

const SENSITIVE =
  /\b(?:ssn|social security|passport|aadhaar|aadhar|tax id|national id|bank account|routing number|driver.?s licen[cs]e)\b/i;

/** A label taken from the field's name or id that is a generated token rather than words. */
function machineLabel(field: FieldDescriptor, label: string): boolean {
  if (/\s/.test(label) || (label !== field.name && label !== field.htmlId)) return false;
  return /\d{3,}/.test(label) || /^(?:input|field|text|question|answer|q)[-_]?(?:id|\d*)$/i.test(label);
}

export function learnAnswer(
  data: VaultData,
  origin: string,
  field: FieldDescriptor,
  rawValue: string,
): LearnOutcome | false {
  // "Current Salary *": the site's required marker is not part of the question.
  const label = (field.label || field.name || field.placeholder).replace(/\s*\*+\s*$/, '').trim();
  const value = rawValue.trim();
  if (!field.supported || !label || !value) return false;

  const identified = identifyField(field);
  // With no visible label, "rec-form_249691000000003169" or "inputId" names nothing a person would
  // recognise, and a stored answer under it would be offered to unrelated fields elsewhere.
  if (!identified && machineLabel(field, label)) return false;
  const fallbackCategory =
    field.type === 'textarea' || field.type === 'contenteditable' ? 'answers' : 'custom';
  const { category, key } = identified ?? {
    category: fallbackCategory,
    key: fallbackCategory === 'answers' ? 'answer' : 'value',
  };
  const keyLabel = identified ? (catalog[category].find((item) => item.key === key)?.label ?? label) : label;
  const save = (entry: VaultEntry, kind: LearnOutcome['kind']): LearnOutcome => {
    entry.values[key] = value;
    entry.updatedAt = Date.now();
    rememberMapping(data, origin, field, entry.id, key, value);
    return { kind, label: keyLabel };
  };

  // 1. Re-editing a field we just learned from (typo fix, changed mind): correct it in place.
  const mapping = data.mappings.find(
    (item) =>
      item.origin === origin && item.signature === field.signature && item.profileId === data.activeProfileId,
  );
  const mapped = mapping && data.entries.find((entry) => entry.id === mapping.entryId);
  if (mapping && mapped && mapping.key === key) {
    if (mapped.values[key] === value) return { kind: 'known', label: keyLabel };
    const learnedHere =
      mapping.learnedValue !== undefined &&
      mapping.learnedValue === mapped.values[key] &&
      (mapped.tags.includes(LEARNED_TAG) || Date.now() - mapping.confirmedAt < CORRECTION_WINDOW_MS);
    if (learnedHere) return save(mapped, 'updated');
  }

  // 2. The value is already stored and fits this field: just remember where it goes.
  const formatted = formatValue(value, field, key);
  const prior =
    formatted !== null &&
    rankCandidates(field, data, origin).find(
      (candidate) => candidate.score >= 75 && candidate.value === formatted,
    );
  if (prior) {
    rememberMapping(data, origin, field, prior.entryId, prior.key);
    return { kind: 'known', label: keyLabel };
  }
  const visible = (entry: VaultEntry) =>
    !entry.profileIds.length || entry.profileIds.includes(data.activeProfileId);
  const sameValue = data.entries.find(
    (entry) =>
      entry.category === category &&
      visible(entry) &&
      (entry.values[key] ?? '').trim() === value &&
      (identified || normalize(entry.label) === normalize(label)),
  );
  if (sameValue) {
    rememberMapping(data, origin, field, sameValue.id, key);
    return { kind: 'known', label: keyLabel };
  }

  // 3. Free-form questions: the same answer under different wording becomes an alias.
  if (!identified) {
    const reworded = data.entries.find(
      (entry) => entry.category === category && visible(entry) && (entry.values[key] ?? '').trim() === value,
    );
    if (reworded) {
      if (![reworded.label, ...reworded.aliases].some((item) => normalize(item) === normalize(label)))
        reworded.aliases.push(label);
      reworded.updatedAt = Date.now();
      rememberMapping(data, origin, field, reworded.id, key);
      return { kind: 'known', label: keyLabel };
    }
  }

  const sensitive = SENSITIVE.test(label);

  // 4. Known kind of information the vault does not have yet: add it to the main entry.
  if (identified && !sensitive) {
    const main = preferredProfileEntry(data, category);
    if (main && !main.values[key]?.trim()) return save(main, 'added');
    if (!main) {
      const entry: VaultEntry = { ...newEntry(category), label: categories[category], isDefault: true };
      data.entries.push(entry);
      return save(entry, 'added');
    }
  }
  if (!identified) {
    const empty = data.entries.find(
      (entry) =>
        entry.category === category &&
        visible(entry) &&
        normalize(entry.label) === normalize(label) &&
        !entry.values[key]?.trim(),
    );
    if (empty) return save(empty, 'added');
  }

  // 5. A different value than the one on file: keep both. The main value stays the default,
  // and this site remembers the variant it was given.
  const entry: VaultEntry = {
    ...newEntry(category),
    label: identified ? `${keyLabel} (learned)` : label,
    tags: [LEARNED_TAG],
    sensitivity: sensitive ? 'sensitive' : 'normal',
    isDefault: false,
  };
  data.entries.push(entry);
  return save(entry, 'added');
}
