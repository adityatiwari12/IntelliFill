import { describe, expect, it } from 'vitest';
import { newEntry, newVault } from '../core/catalog';
import {
  cosineSimilarity,
  fieldSignature,
  formatValue,
  normalize,
  rankCandidates,
  reviewField,
} from '../core/matching';
import type { FieldDescriptor } from '../core/types';

function field(overrides: Partial<FieldDescriptor> = {}): FieldDescriptor {
  const result: FieldDescriptor = {
    id: 'field',
    signature: '',
    tag: 'input',
    type: 'text',
    name: '',
    htmlId: '',
    label: '',
    placeholder: '',
    autocomplete: '',
    context: '',
    required: false,
    populated: false,
    pattern: '',
    maxLength: -1,
    options: [],
    supported: true,
    ...overrides,
  };
  result.signature = fieldSignature(result);
  return result;
}
describe('matching and formatting', () => {
  it('scores normalized and orthogonal embedding vectors', () => {
    expect(cosineSimilarity([1, 2], [2, 4])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 2])).toBe(0);
  });
  it('normalizes multilingual and camel-case labels', () => {
    expect(normalize('givenName_ Súrname')).toBe('given name surname');
  });
  it('matches an exact surname alias and autocomplete', () => {
    const vault = newVault();
    vault.entries.push({
      ...newEntry('personal'),
      label: 'Identity',
      values: { firstName: 'Ada', lastName: 'Lovelace' },
    });
    expect(rankCandidates(field({ label: 'Surname' }), vault, 'https://example.test')[0]?.value).toBe(
      'Lovelace',
    );
    expect(reviewField(field({ autocomplete: 'given-name' }), vault, 'https://example.test').status).toBe(
      'ready',
    );
  });
  it('requires review when multiple emails are equally plausible', () => {
    const vault = newVault();
    vault.entries.push(
      { ...newEntry('contact'), label: 'Contact', values: { email: 'a@example.test' } },
      { ...newEntry('contact'), label: 'Contact details', values: { email: 'b@example.test' } },
    );
    expect(reviewField(field({ type: 'email', label: 'Email' }), vault, 'https://example.test').status).toBe(
      'attention',
    );
  });
  it('prefers the personal email when a generic email field has several purposes on file', () => {
    const vault = newVault();
    vault.entries.push(
      { ...newEntry('contact'), label: 'Personal', values: { email: 'a@example.test' } },
      { ...newEntry('contact'), label: 'Work', values: { email: 'b@example.test' } },
    );
    const review = reviewField(field({ type: 'email', label: 'Email' }), vault, 'https://example.test');
    expect(review.status).toBe('ready');
    expect(review.candidates[0]?.value).toBe('a@example.test');
  });
  it('uses form context to resolve ambiguous name fields', () => {
    const vault = newVault();
    vault.entries.push(
      { ...newEntry('personal'), label: 'Identity', values: { fullName: 'Ada Lovelace' } },
      { ...newEntry('education'), label: 'Education', values: { institution: 'Example University' } },
    );
    expect(
      rankCandidates(field({ label: 'Name', context: 'Education history' }), vault, 'https://example.test')[0]
        ?.value,
    ).toBe('Example University');
  });
  it('honors field constraints and does not truncate', () => {
    expect(formatValue('2025-01-04', field({ placeholder: 'DD/MM/YYYY' }), 'birthDate')).toBe('04/01/2025');
    expect(formatValue('bad-email', field({ type: 'email' }), 'email')).toBeNull();
    expect(formatValue('abcdef', field({ maxLength: 3 }), 'value')).toBeNull();
    expect(formatValue('India', field({ options: [{ label: 'India', value: 'IN' }] }), 'country')).toBe('IN');
    expect(formatValue('2025-02-31', field({ type: 'date' }), 'birthDate')).toBeNull();
  });
  it('treats a match-anything pattern as no pattern (Zoho Recruit sets pattern=".+")', () => {
    for (const pattern of ['.+', '.*', '^.+$', '\\S+', '[\\s\\S]*'])
      expect(formatValue('Aditya', field({ pattern }), 'firstName')).toBe('Aditya');
    expect(formatValue('', field({ pattern: '.+' }), 'value')).toBeNull();
    expect(formatValue('two words', field({ pattern: '\\S+' }), 'value')).toBeNull();
    // Other expressions are still not run.
    expect(formatValue('Aditya', field({ pattern: '[A-Za-z]+' }), 'firstName')).toBeNull();
  });
  it('transforms phone numbers only for an explicit format requirement', () => {
    expect(
      formatValue(
        '+919876543210',
        field({ type: 'tel', label: '10 digit mobile number', maxLength: 10 }),
        'phone',
      ),
    ).toBe('9876543210');
    expect(
      formatValue('9876543210', field({ type: 'tel', label: 'International phone number' }), 'phone', 'IN'),
    ).toBe('+919876543210');
    expect(
      formatValue('9876543210', field({ type: 'tel', label: 'International phone number' }), 'phone'),
    ).toBeNull();
  });
  it('derives the GitHub username from a verified profile URL', () => {
    const vault = newVault();
    vault.entries.push({
      ...newEntry('links'),
      label: 'GitHub',
      values: { githubUrl: 'https://github.com/example' },
    });
    expect(rankCandidates(field({ label: 'GitHub username' }), vault, 'https://example.test')[0]?.value).toBe(
      'example',
    );
  });
  it('keeps populated and unsupported fields out of ready state', () => {
    const vault = newVault();
    expect(reviewField(field({ populated: true }), vault, 'https://example.test').status).toBe('populated');
    expect(reviewField(field({ supported: false }), vault, 'https://example.test').status).toBe(
      'unsupported',
    );
  });
  it('uses confirmed mappings only on their matching origin and profile', () => {
    const vault = newVault();
    const entry = { ...newEntry('custom'), label: 'Registration identifier', values: { value: 'ABC123' } };
    vault.entries.push(entry);
    const input = field({ label: 'Applicant reference' });
    vault.mappings.push({
      id: 'mapping',
      origin: 'https://example.test',
      signature: input.signature,
      profileId: vault.activeProfileId,
      entryId: entry.id,
      key: 'value',
      version: 1,
      confirmedAt: Date.now(),
    });
    expect(rankCandidates(input, vault, 'https://example.test')[0]?.score).toBe(99);
    expect(rankCandidates(input, vault, 'https://other.test')[0]?.score ?? 0).toBeLessThan(95);
  });
});
