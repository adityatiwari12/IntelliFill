import { catalog, categories, newEntry } from './catalog';
import type { Category, VaultEntry } from './types';

export function importEntries(text: string, filename: string): VaultEntry[] {
  if (text.length > 1_000_000) throw new Error('Import must be under 1 MB.');
  if (filename.toLowerCase().endsWith('.json')) {
    const parsed = JSON.parse(text) as unknown;
    const records = Array.isArray(parsed) ? parsed : (parsed as { entries?: unknown })?.entries;
    if (!Array.isArray(records) || !records.length || records.length > 250)
      throw new Error('Expected an array of up to 250 vault entries.');
    return records.map((record: unknown) => {
      if (!record || typeof record !== 'object') throw new Error('Invalid entry in import.');
      const input = record as Partial<VaultEntry>;
      if (
        typeof input.category !== 'string' ||
        !Object.hasOwn(categories, input.category) ||
        typeof input.label !== 'string' ||
        !input.label.trim() ||
        !input.values ||
        typeof input.values !== 'object'
      )
        throw new Error('Each entry needs a valid category, label and values object.');
      const category = input.category as Category;
      const allowed = new Set(catalog[category].map((item) => item.key));
      const values = Object.fromEntries(
        Object.entries(input.values).map(([key, value]) => {
          if (!allowed.has(key) || typeof value !== 'string')
            throw new Error(`Unsupported field in ${input.label}.`);
          return [key, value];
        }),
      );
      const entry = newEntry(category);
      return {
        ...entry,
        label: input.label.trim(),
        values,
        description: typeof input.description === 'string' ? input.description : '',
        aliases: Array.isArray(input.aliases)
          ? input.aliases.filter((value) => typeof value === 'string')
          : [],
        tags: Array.isArray(input.tags) ? input.tags.filter((value) => typeof value === 'string') : [],
        sensitivity: input.sensitivity === 'sensitive' ? 'sensitive' : entry.sensitivity,
      };
    });
  }
  if (!filename.toLowerCase().endsWith('.txt'))
    throw new Error('Choose a JSON profile file or a plain-text resume.');
  const entries: VaultEntry[] = [];
  const emails = new Set(text.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g) ?? []);
  for (const email of emails)
    entries.push({ ...newEntry('contact'), label: 'Imported email', values: { email } });
  const phones = new Set(
    (text.match(/(?:\+\d{1,3}[ -]?)?(?:\(?\d{2,5}\)?[ -]?)\d{3,5}[ -]?\d{4}\b/g) ?? []).filter(
      (value) => value.replace(/\D/g, '').length >= 10,
    ),
  );
  for (const phone of phones)
    entries.push({ ...newEntry('contact'), label: 'Imported phone', values: { phone } });
  for (const match of text.matchAll(
    /https?:\/\/(?:www\.)?(github\.com|linkedin\.com|leetcode\.com|hackerrank\.com)\/[^\s<>()]+/gi,
  )) {
    const host = match[1]!.toLowerCase().split('.')[0]!;
    const url = match[0].replace(/[.,;]+$/, '');
    entries.push({ ...newEntry('links'), label: `Imported ${host}`, values: { [`${host}Url`]: url } });
  }
  if (!entries.length)
    throw new Error('No email, phone or supported professional links were found. Add information manually.');
  return entries.slice(0, 40);
}
