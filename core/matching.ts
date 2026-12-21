import Fuse from 'fuse.js';
import { getCountries, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/min';
import { catalog } from './catalog';
import type { Candidate, Category, FieldDescriptor, ReviewField, VaultData, VaultEntry } from './types';

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let aNorm = 0;
  let bNorm = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!,
      y = b[i]!;
    dot += x * y;
    aNorm += x * x;
    bNorm += y * y;
  }
  return aNorm && bNorm ? dot / Math.sqrt(aNorm * bNorm) : 0;
}

export function normalize(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
export function fieldSignature(
  field: Pick<FieldDescriptor, 'name' | 'htmlId' | 'label' | 'type' | 'autocomplete' | 'context'>,
): string {
  return normalize(
    [field.type, field.name, field.htmlId, field.label, field.autocomplete, field.context].join(' '),
  ).slice(0, 650);
}
/**
 * Reduce conversational wording to the thing being asked for:
 * "What is your full name?*" -> "full name", "Phone number (WhatsApp preferred)" -> "phone number".
 */
export function canonicalLabel(text: string): string {
  let value = normalize(text.replace(/\([^)]*\)/g, ' ').replace(/\*/g, ' '));
  const lead =
    /^(?:(?:please|kindly)\s+)?(?:(?:what|which)\s+(?:is|s|are)\s+|whats\s+|(?:enter|provide|share|type|give|state|tell us|add|input|fill in|mention|write)\s+|(?:may|can|could)\s+(?:we|you)\s+(?:have|get|share|provide)\s+)?(?:your\s+|the\s+|ur\s+)?/;
  for (let i = 0; i < 2; i++) value = value.replace(lead, '');
  return value.replace(/\s+(?:here|please|below|required|optional)$/, '').trim();
}
function contextualLabel(field: FieldDescriptor): string {
  const label =
    canonicalLabel(field.label || field.name || field.placeholder) ||
    normalize(field.label || field.name || field.placeholder);
  const ctx = normalize(field.context.split('|')[0] ?? '');
  if (label === 'name' && /personal|applicant|identity|contact/.test(ctx)) return 'full name';
  if (label === 'name' && /education|academic|school|university/.test(ctx)) return 'institution';
  if (label === 'name' && /employment|experience|employer|company/.test(ctx)) return 'organisation';
  if (label === 'name' && /payment|cardholder|billing/.test(ctx)) return 'cardholder name';
  return label;
}
const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
];
/** "2 weeks", "within two weeks", "1 month", "Immediately" -> days. */
function durationInDays(text: string): number | undefined {
  const value = text.toLowerCase();
  if (/\bimmediate(?:ly)?\b|\bright away\b/.test(value)) return 0;
  const found =
    /(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(day|week|month)s?\b/.exec(
      value,
    );
  if (!found) return undefined;
  const count = /\d/.test(found[1]!) ? Number(found[1]) : NUMBER_WORDS.indexOf(found[1]!);
  return count * { day: 1, week: 7, month: 30 }[found[2] as 'day' | 'week' | 'month'];
}
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
/** Write an ISO date the way a placeholder example shows one: "16 June 2014", "Jun 16, 2014", "June 2014". */
function likeExample(iso: string, example: string): string | undefined {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const sample = example.trim();
  const word = /[A-Za-z]+/.exec(sample)?.[0] ?? '';
  const month = MONTHS.find((name) => name.toLowerCase().startsWith(word.toLowerCase()) && word.length >= 3);
  if (!month) return undefined;
  const name = word.length > 3 ? MONTHS[m - 1]! : MONTHS[m - 1]!.slice(0, 3);
  const dayFirst = /^\d{1,2}([ -])[A-Za-z]+\1\d{4}$/.exec(sample);
  if (dayFirst) return [d, name, y].join(dayFirst[1]);
  if (/^[A-Za-z]+ \d{1,2},? \d{4}$/.test(sample))
    return `${name} ${d}${sample.includes(',') ? ',' : ''} ${y}`;
  if (/^[A-Za-z]+ \d{4}$/.test(sample)) return `${name} ${y}`;
  return undefined;
}
export function formatValue(
  value: string,
  field: FieldDescriptor,
  key: string,
  country?: CountryCode,
): string | null {
  let result = value.trim();
  if (!result) return null;
  if (key === 'phone') {
    const hint = normalize(`${field.label} ${field.placeholder} ${field.name}`);
    const national =
      /\b(domestic|national|without country code|10 digit|10 digits)\b/.test(hint) ||
      field.pattern === '\\d{10}' ||
      field.maxLength === 10;
    const international =
      /\b(international|with country code|e 164)\b/.test(hint) || field.placeholder.trim().startsWith('+');
    if (national || international) {
      const parsed = parsePhoneNumberFromString(result, country);
      if (!parsed?.isPossible()) return null;
      result = international ? parsed.number : parsed.nationalNumber;
    }
  }
  if (field.type === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) return null;
    const date = new Date(`${result}T00:00:00Z`);
    if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== result) return null;
  } else if (/Date$|^(?:workStart|workEnd|educationStart)$/.test(key) && /^\d{4}-\d{2}-\d{2}$/.test(result)) {
    const [y, m, d] = result.split('-');
    const hint = `${field.label} ${field.placeholder}`.toLowerCase();
    if (/dd[/. -]mm[/. -]yyyy/.test(hint)) result = `${d}/${m}/${y}`;
    else if (/mm[/. -]dd[/. -]yyyy/.test(hint)) result = `${m}/${d}/${y}`;
    else if (/graduation year|year of graduation/.test(hint)) result = y!;
    else result = likeExample(result, field.placeholder) ?? result;
  }
  // "Experience (in years)", "Available to join (in days)": only a number belongs here.
  const unit = /\b(?:in|no\.? of|number of)\s+(years?|months?|days?)\b/i
    .exec(field.label)?.[1]
    ?.toLowerCase();
  if (unit || field.type === 'number') {
    const plain = result.replace(/,/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(plain)) {
      const days =
        unit?.startsWith('day') || /\bdays?\b/i.test(field.label) ? durationInDays(result) : undefined;
      if (days === undefined) return null;
      result = String(days);
    }
  }
  if (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) return null;
  if (field.type === 'url' || key.endsWith('Url')) {
    try {
      if (!['http:', 'https:'].includes(new URL(result).protocol)) return null;
    } catch {
      return null;
    }
  }
  if (field.type === 'number' && (!/^-?\d+(\.\d+)?$/.test(result) || !Number.isFinite(Number(result))))
    return null;
  if (field.type === 'number') {
    const number = Number(result);
    const minimum = field.min ? Number(field.min) : undefined;
    const maximum = field.max ? Number(field.max) : undefined;
    if (minimum !== undefined && Number.isFinite(minimum) && number < minimum) return null;
    if (maximum !== undefined && Number.isFinite(maximum) && number > maximum) return null;
    const step = field.step === 'any' ? undefined : Number(field.step || '1');
    if (step && Number.isFinite(step) && step > 0) {
      const quotient = (number - (minimum ?? 0)) / step;
      if (Math.abs(quotient - Math.round(quotient)) > 0.0000001) return null;
    }
  }
  if (field.type === 'date' && ((field.min && result < field.min) || (field.max && result > field.max)))
    return null;
  if (field.type === 'tel' && !/^[+\d][\d ().-]{4,}$/.test(result)) return null;
  if (field.maxLength >= 0 && result.length > field.maxLength) return null;
  if ((field.minLength ?? -1) >= 0 && result.length < field.minLength!) return null;
  if (field.type === 'checkbox') {
    const normalized = normalize(result);
    return ['yes', 'true', '1'].includes(normalized)
      ? 'true'
      : ['no', 'false', '0'].includes(normalized)
        ? 'false'
        : null;
  }
  if (field.options.length) {
    const matching = field.options.filter(
      (option) =>
        normalize(option.value) === normalize(result) || normalize(option.label) === normalize(result),
    );
    return matching.length === 1 ? matching[0]!.value : null;
  }
  // Complex validation expressions are untrusted and can be computationally expensive. Digit
  // counts and match-anything forms (Zoho Recruit puts pattern=".+" on every box) are safe to run.
  if (
    field.pattern &&
    !/^(?:\^)?(?:(?:\[\d-\]|\\d|\[0-9\])\{\d{1,2}\}|(?:\.|\\S|\[\\s\\S\])[+*])(?:\$)?$/.test(field.pattern)
  )
    return null;
  if (field.pattern && !new RegExp(`^(?:${field.pattern})$`).test(result)) return null;
  return result;
}
export type Purpose = 'personal' | 'college' | 'work';
const purposePatterns: Array<[Purpose, RegExp]> = [
  [
    'college',
    /\b(?:college|university|uni|institute|institution|institutional|student|academic|campus|school|edu)\b/,
  ],
  ['work', /\b(?:work|office|business|company|corporate|employer|employee)\b/],
  ['personal', /\b(?:personal|private|home)\b/],
];
function purposeOf(text: string): Purpose | undefined {
  const value = normalize(text);
  return purposePatterns.find(([, pattern]) => pattern.test(value))?.[0];
}
export const isEmailKey = (key: string) => key === 'email' || key.endsWith('Email');
const keyPurposes: Record<string, Purpose> = { collegeEmail: 'college', workEmail: 'work' };
/** What a form field asks for, judged only from its own wording (not page context). */
export function fieldPurpose(field: Pick<FieldDescriptor, 'label' | 'name' | 'htmlId' | 'placeholder'>) {
  return purposeOf([field.label, field.name, field.htmlId, field.placeholder].join(' '));
}
export function mentionsEmail(
  field: Pick<FieldDescriptor, 'type' | 'label' | 'name' | 'htmlId' | 'placeholder'>,
) {
  if (['checkbox', 'radio', 'select'].includes(field.type)) return false;
  return (
    field.type === 'email' ||
    /\b(?:e ?mail|mail id|email id)\b/.test(
      normalize([field.label, field.name, field.htmlId, field.placeholder].join(' ')),
    )
  );
}
/** What a stored value is for: explicit key, then the entry's own wording, then its domain. */
export function valuePurpose(entry: VaultEntry, key: string, value: string): Purpose | undefined {
  if (keyPurposes[key]) return keyPurposes[key];
  const labelled = purposeOf([entry.label, entry.description, ...entry.tags, ...entry.aliases].join(' '));
  if (labelled) return labelled;
  if (isEmailKey(key) && /@[^@]*\.(?:edu|ac)(?:\.[a-z]{2})?$|@[^@]*\.edu\./i.test(value)) return 'college';
  return undefined;
}
/** Free-text questions want prose: never a contact detail or a date. */
const freeText = (field: FieldDescriptor) => field.type === 'textarea' || field.type === 'contenteditable';
function typeCompatible(key: string, field: FieldDescriptor): boolean {
  if (
    freeText(field) &&
    (key === 'phone' || isEmailKey(key) || /Date$|workStart|workEnd|educationStart/.test(key))
  )
    return false;
  if (field.type === 'email') return isEmailKey(key) || key === 'value';
  if (field.type === 'tel') return key === 'phone' || key === 'value';
  if (field.type === 'url') return key.endsWith('Url') || key === 'value';
  if (field.type === 'date') return /Date$|workStart|workEnd|educationStart|value/.test(key);
  // Text inputs behind a date picker ("dateOfJoining", "Date of Relieving") take only dates.
  if (
    field.type === 'text' &&
    /\b(?:date|joining|relieving|completion)\b/.test(
      normalize(`${field.name} ${field.htmlId} ${field.label}`),
    )
  )
    return /Date$|workStart|workEnd|educationStart|value|answer/.test(key);
  return true;
}
function entryValueCompatible(
  entry: VaultEntry,
  key: string,
  value: string,
  field: FieldDescriptor,
): boolean {
  if (!typeCompatible(key, field)) return false;
  if (entry.category !== 'custom' || !entry.dataType || entry.dataType === 'text') return true;
  const expected = entry.dataType === 'boolean' ? 'checkbox' : entry.dataType;
  if (['email', 'url', 'number', 'date', 'checkbox', 'tel'].includes(field.type) && field.type !== expected)
    return false;
  return (
    formatValue(
      value,
      {
        ...field,
        type: expected,
        options: [],
        pattern: '',
        minLength: -1,
        maxLength: -1,
        min: undefined,
        max: undefined,
        step: 'any',
      },
      'value',
    ) !== null
  );
}
function phoneCountry(vault: VaultData): CountryCode | undefined {
  const countries = new Set(
    vault.entries
      .filter((entry) => !entry.profileIds.length || entry.profileIds.includes(vault.activeProfileId))
      .flatMap((entry) => [entry.values.country, entry.values.residenceCountry].filter(Boolean))
      .map((value) => normalize(value!)),
  );
  if (countries.size !== 1) return;
  const value = [...countries][0]!;
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  return getCountries().find(
    (code) => normalize(code) === value || normalize(names.of(code) ?? '') === value,
  );
}
function entryValues(entry: VaultEntry): Record<string, string> {
  const values = { ...entry.values };
  if (entry.category === 'personal' && !values.fullName && values.firstName && values.lastName) {
    values.fullName = [values.firstName, values.middleName, values.lastName].filter(Boolean).join(' ');
  }
  if (entry.category === 'personal' && values.fullName && !values.firstName && !values.lastName) {
    const parts = values.fullName.trim().split(/\s+/);
    if (parts.length >= 2) {
      values.firstName = parts[0]!;
      values.lastName = parts[parts.length - 1]!;
      if (parts.length > 2 && !values.middleName) values.middleName = parts.slice(1, -1).join(' ');
    }
  }
  if (entry.category === 'links' && !values.githubUsername && values.githubUrl) {
    try {
      const url = new URL(values.githubUrl);
      const path = url.pathname.split('/').filter(Boolean);
      if (url.hostname === 'github.com' && path.length === 1) values.githubUsername = path[0]!;
    } catch {
      /* invalid URL is handled by formatting */
    }
  }
  return values;
}
export function identifyField(field: FieldDescriptor): { category: Category; key: string } | undefined {
  const definitions = (Object.entries(catalog) as [Category, typeof catalog.personal][])
    .filter(([category]) => category !== 'payment' && category !== 'custom')
    .flatMap(([category, items]) =>
      items
        .filter((item) => item.key !== 'answer' && typeCompatible(item.key, field))
        .map((item) => ({ category, ...item })),
    );
  const label = contextualLabel(field);
  const exact = (value: string) =>
    definitions.filter((item) => [item.label, item.key, ...item.aliases].map(normalize).includes(value));
  const autocomplete = definitions.filter(
    (item) => item.autocomplete && field.autocomplete.split(/\s+/).includes(item.autocomplete),
  );
  const labels = exact(label);
  const attributes = [normalize(field.name), normalize(field.htmlId), canonicalLabel(field.placeholder)]
    .filter(Boolean)
    .flatMap(exact);
  const uniqueAttributes = [...new Map(attributes.map((item) => [item.key, item])).values()];
  const match =
    autocomplete.length === 1
      ? autocomplete[0]
      : labels.length === 1
        ? labels[0]
        : !labels.length && uniqueAttributes.length === 1
          ? uniqueAttributes[0]
          : undefined;
  const resolved = match
    ? { category: match.category, key: match.key }
    : mentionsEmail(field)
      ? { category: 'contact' as const, key: 'email' }
      : undefined;
  if (resolved && isEmailKey(resolved.key)) {
    const purpose = fieldPurpose(field);
    return {
      category: 'contact',
      key: purpose === 'college' ? 'collegeEmail' : purpose === 'work' ? 'workEmail' : 'email',
    };
  }
  if (resolved) return resolved;
  if (field.type === 'tel') return { category: 'contact', key: 'phone' };
  return undefined;
}
const CONFIRMED = 'Previously confirmed mapping';
const repeatable: Partial<Record<VaultEntry['category'], string[]>> = {
  experience: ['workStart', 'workEnd'],
  education: ['educationStart', 'graduationDate'],
};
/**
 * Saved records in the order repeated cards list them: the default first, then the most recent.
 * Card n on a form ("ExperienceDetails[n]") takes the n-th record.
 */
/**
 * For a field in a repeated card: 'this' for the record at the card's position, 'other' for
 * records that belong elsewhere (another position, or the other section), 'free' otherwise.
 */
function cardFilter(
  field: FieldDescriptor,
  vault: VaultData,
): (entry: VaultEntry) => 'this' | 'other' | 'free' {
  const orders = new Map<string, VaultEntry[]>();
  const section = cardSection(field);
  return (entry) => {
    if (field.repeat === undefined || !repeatable[entry.category]) return 'free';
    // "EducationDetails[0].location" is not a job's location, and the other way round.
    if (section && section !== entry.category) return 'other';
    if (!orders.has(entry.category)) orders.set(entry.category, recordOrder(vault, entry.category));
    return orders.get(entry.category)![field.repeat] === entry ? 'this' : 'other';
  };
}
/** The repeatable section a card field's name or id points at, if it says. */
function cardSection(field: FieldDescriptor): VaultEntry['category'] | undefined {
  const names = `${field.name} ${field.htmlId}`;
  const education = /educat|academ|qualif|school|college|universit/i.test(names);
  const experience = /experien|employ|work|job|compan|intern/i.test(names);
  return education === experience ? undefined : education ? 'education' : 'experience';
}
export function recordOrder(vault: VaultData, category: VaultEntry['category']): VaultEntry[] {
  const [start, end] = repeatable[category] ?? [];
  const latest = (entry: VaultEntry) => entry.values[start!] || entry.values[end!] || '';
  return vault.entries
    .filter((entry) => entry.category === category)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || latest(b).localeCompare(latest(a)));
}
export function rankCandidates(field: FieldDescriptor, vault: VaultData, origin: string): Candidate[] {
  if (!field.supported) return [];
  const active = vault.profiles.find((profile) => profile.id === vault.activeProfileId);
  const label = contextualLabel(field);
  // "Branch / Major", "Mobile or WhatsApp number": any one of the alternatives is an exact match.
  const alternatives = (field.label || '').split(/\s*(?:\/|\bor\b)\s*/i);
  const labelParts =
    alternatives.length > 1 ? alternatives.map((part) => canonicalLabel(part)).filter(Boolean) : [];
  const sources = [
    label,
    normalize(field.name),
    normalize(field.htmlId),
    canonicalLabel(field.placeholder),
  ].filter(Boolean);
  const context = normalize(field.context);
  const identified = identifyField(field);
  const learned = vault.mappings.find(
    (mapping) =>
      mapping.origin === origin &&
      mapping.signature === field.signature &&
      mapping.profileId === vault.activeProfileId &&
      mapping.version === 1,
  );
  const candidates: Candidate[] = [];
  const inCard = cardFilter(field, vault);
  for (const entry of vault.entries) {
    if (entry.category === 'payment') continue;
    const card = inCard(entry);
    if (card === 'other') continue;
    const positioned = card === 'this';
    const values = entryValues(entry);
    for (const [key, raw] of Object.entries(values)) {
      const definition = catalog[entry.category].find((item) => item.key === key);
      if (!definition || !entryValueCompatible(entry, key, raw, field)) continue;
      const value = formatValue(raw, field, key, key === 'phone' ? phoneCountry(vault) : undefined);
      if (value === null) continue;
      const custom = entry.category === 'custom' || key === 'answer';
      const aliases = [
        ...(custom ? [entry.label, entry.description] : [definition.label, ...definition.aliases, key]),
        ...entry.aliases,
      ]
        .map(normalize)
        .filter(Boolean);
      let score = 0;
      let explanation = '';
      if (learned?.entryId === entry.id && learned.key === key) {
        score = 99;
        explanation = CONFIRMED;
      } else if (
        definition.autocomplete &&
        field.autocomplete.split(/\s+/).includes(definition.autocomplete)
      ) {
        score = 98;
        explanation = 'Browser autocomplete attribute';
      } else if (aliases.includes(label) || labelParts.some((part) => aliases.includes(part))) {
        score = 96;
        explanation = 'Exact field label or alias';
      } else if (sources.some((source) => aliases.includes(source))) {
        score = 94;
        explanation = 'Matching field attribute';
      } else if (
        aliases.some(
          (alias) => alias.length > 4 && sources.some((source) => ` ${source} `.includes(` ${alias} `)),
        )
      ) {
        score = 80;
        explanation = 'Related field wording';
      } else if (sources.some((source) => source.length >= 4) && aliases.length) {
        // Very short attribute values ("why", "q1") match almost anything fuzzily.
        const fuse = new Fuse(aliases, { includeScore: true, threshold: 0.35 });
        const distance = Math.min(
          ...sources
            .filter((source) => source.length >= 4)
            .map((source) => fuse.search(source)[0]?.score ?? 1),
        );
        if (distance < 0.35) {
          score = Math.round(86 - distance * 60);
          explanation = 'Similar field wording';
        }
      }
      // A loose wording match never puts a paragraph into a one-line box ("Location" vs "Certifications").
      if (score && score < 94 && !freeText(field) && value.length > 60) continue;
      // A field the catalog already knows ("Middle name") takes only its own key: a near-miss
      // such as "first name" is not an answer to it.
      if (
        score &&
        score < 94 &&
        identified &&
        identified.key !== key &&
        !isEmailKey(key) &&
        entry.category !== 'custom' &&
        key !== 'answer'
      )
        continue;
      if (
        !score &&
        ((mentionsEmail(field) && isEmailKey(key)) || (field.type === 'tel' && key === 'phone'))
      ) {
        score = 77;
        explanation = 'Compatible input type';
      }
      const mapped = learned?.entryId === entry.id && learned.key === key;
      if (score && !mapped && isEmailKey(key) && mentionsEmail(field)) {
        // People keep several addresses (personal, college, work). Match the one the field asks for.
        const wanted = fieldPurpose(field);
        const offered = valuePurpose(entry, key, raw);
        if (wanted && (offered === wanted || (wanted === 'personal' && !offered))) {
          score = Math.max(score, 90) + 6;
          explanation = `Matches the ${wanted} email the field asks for`;
        } else if (wanted) score -= offered ? 15 : 5;
        else if (offered && offered !== 'personal') score -= 6;
      }
      if (score && !mapped && entry.tags.includes('learned')) score -= 4;
      if (score && label === 'cardholder name') continue;
      // A role that has ended is not the answer to "current company / current role".
      if (
        score &&
        entry.category === 'experience' &&
        /\b(?:current|present)\b/.test(label) &&
        normalize(entry.values.currentEmployment ?? '') === 'no'
      )
        continue;
      if (score <= 0) continue;
      if (entry.profileIds.includes(vault.activeProfileId) || active?.preferredEntryIds.includes(entry.id))
        score += 3;
      else if (entry.profileIds.length) score -= 5;
      if (entry.isDefault) score += 1;
      if (positioned) score += 4;
      if (
        entry.category === 'address' &&
        /billing|mailing|permanent|residential/.test(context) &&
        context.includes(normalize(entry.label))
      )
        score += 3;
      if (
        entry.category === 'experience' &&
        /current|present/.test(`${label} ${context}`) &&
        normalize(entry.values.currentEmployment ?? '') === 'yes'
      )
        score += 3;
      candidates.push(toCandidate(entry, key, value, Math.min(100, score), explanation, field));
    }
  }
  const confirmed = (candidate: Candidate) => (candidate.explanation === CONFIRMED ? 1 : 0);
  return candidates.sort((a, b) => confirmed(b) - confirmed(a) || b.score - a.score).slice(0, 8);
}
function toCandidate(
  entry: VaultEntry,
  key: string,
  value: string,
  score: number,
  explanation: string,
  field?: FieldDescriptor,
): Candidate {
  return {
    entryId: entry.id,
    key,
    label: `${entry.label} · ${catalog[entry.category].find((def) => def.key === key)?.label ?? key}`,
    category: entry.category,
    value,
    score,
    explanation,
    sensitive:
      entry.sensitivity === 'sensitive' ||
      // A legal statement: always confirmed. Salaries are the user's own figures and refill like any answer.
      key === 'workAuthorisation' ||
      /\b(?:ssn|social security|passport|aadhaar|aadhar|tax id|national id|bank account|routing number|driver.?s licen[cs]e)\b/i.test(
        `${entry.label} ${field?.label ?? ''} ${field?.name ?? ''}`,
      ),
    compatible: true,
  };
}
export function manualCandidates(field: FieldDescriptor, vault: VaultData): Candidate[] {
  if (!field.supported) return [];
  const inCard = cardFilter(field, vault);
  return vault.entries
    .filter((entry) => entry.category !== 'payment' && inCard(entry) !== 'other')
    .flatMap((entry) =>
      Object.entries(entryValues(entry)).flatMap(([key, raw]) => {
        if (!entryValueCompatible(entry, key, raw, field)) return [];
        const value = formatValue(raw, field, key, key === 'phone' ? phoneCountry(vault) : undefined);
        return value === null ? [] : [toCandidate(entry, key, value, 0, 'Manual mapping', field)];
      }),
    );
}
export function reviewField(field: FieldDescriptor, vault: VaultData, origin: string): ReviewField {
  if (!field.supported) return { field, candidates: [], status: 'unsupported' };
  const candidates = rankCandidates(field, vault, origin);
  if (field.populated) return { field, candidates, status: 'populated' };
  const top = candidates[0];
  const ambiguous =
    !!candidates[1] &&
    top!.explanation !== CONFIRMED &&
    top!.value !== candidates[1].value &&
    top!.score - candidates[1].score < 4;
  return {
    field,
    candidates,
    status:
      top &&
      top.score >= vault.settings.highThreshold &&
      !top.sensitive &&
      !ambiguous &&
      field.type !== 'checkbox'
        ? 'ready'
        : 'attention',
  };
}
