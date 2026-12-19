import type { FieldDescriptor, VaultDocument } from './types';

/** What an upload field asks for, and what a stored document is. */
export type DocumentPurpose = 'resume' | 'cover' | 'transcript' | 'photo';

const purposes: Array<[DocumentPurpose, RegExp]> = [
  ['cover', /cover[\s_-]*letter|motivation[\s_-]*letter|\bsop\b|statement[\s_-]*of[\s_-]*purpose/i],
  ['transcript', /transcript|mark[\s_-]*sheet|grade[\s_-]*(?:card|sheet)|certificate/i],
  ['photo', /\bphoto|picture|headshot|avatar|profile[\s_-]*(?:image|pic)|selfie/i],
  ['resume', /r[eé]sum[eé]|\bcv\b|curriculum[\s_-]*vitae|bio[\s_-]*data/i],
];

export function purposeOf(text: string): DocumentPurpose | undefined {
  return purposes.find(([, pattern]) => pattern.test(text))?.[0];
}

export function fieldDocumentPurpose(field: FieldDescriptor): DocumentPurpose | undefined {
  // The field's own words come first: a "Resume" box near a "Cover letter" heading is still a resume box.
  return (
    purposeOf(`${field.label} ${field.name} ${field.htmlId} ${field.placeholder}`) ?? purposeOf(field.context)
  );
}

export function documentPurpose(doc: VaultDocument): DocumentPurpose | undefined {
  return purposeOf(doc.tags.join(' ')) ?? purposeOf(doc.name.replace(/[_.-]+/g, ' '));
}

/** Tags a freshly uploaded document gets from its file name. */
export function suggestedTags(name: string): string[] {
  const purpose = purposeOf(name.replace(/[_.-]+/g, ' '));
  return purpose
    ? [{ resume: 'resume', cover: 'cover letter', transcript: 'transcript', photo: 'photo' }[purpose]]
    : [];
}

/** Whether a document satisfies the input's accept="" list (extensions, exact types, or type/*). */
export function accepts(accept: string | undefined, doc: Pick<VaultDocument, 'name' | 'mime'>): boolean {
  const rules = (accept ?? '')
    .split(',')
    .map((rule) => rule.trim().toLowerCase())
    .filter(Boolean);
  if (!rules.length) return true;
  const name = doc.name.toLowerCase();
  const mime = doc.mime.toLowerCase();
  return rules.some((rule) =>
    rule.startsWith('.')
      ? name.endsWith(rule)
      : rule.endsWith('/*')
        ? mime.startsWith(rule.slice(0, -1))
        : mime === rule,
  );
}

export interface DocumentChoice {
  /** Documents to offer, best first. */
  choices: VaultDocument[];
  /** Attach this one without asking (single fitting document, or the one chosen on this site before). */
  auto?: VaultDocument;
}

/**
 * Pick documents for an upload field. One fitting document is attached directly; with several
 * (say, two resumes) the user chooses, and that choice is reused on the same site next time.
 */
export function documentChoices(
  field: FieldDescriptor,
  documents: VaultDocument[],
  origin: string,
): DocumentChoice {
  const wanted = fieldDocumentPurpose(field);
  const usable = documents.filter(
    (doc) => accepts(field.accept, doc) && (wanted !== 'photo' || doc.mime.startsWith('image/')),
  );
  const fitting = wanted ? usable.filter((doc) => documentPurpose(doc) === wanted) : [];
  const usedHere = (doc: VaultDocument) => doc.usedOn?.[origin] ?? 0;
  const recent = (doc: VaultDocument) => Math.max(doc.lastUsedAt ?? 0, doc.addedAt);
  const order = (a: VaultDocument, b: VaultDocument) => usedHere(b) - usedHere(a) || recent(b) - recent(a);
  const rest = usable.filter((doc) => !fitting.includes(doc)).sort(order);
  const choices = [...fitting.sort(order), ...rest].slice(0, 6);
  if (fitting.length === 1) return { choices, auto: fitting[0] };
  const remembered = fitting.find((doc) => usedHere(doc) > 0);
  return { choices, auto: remembered };
}
