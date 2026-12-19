import { describe, expect, it } from 'vitest';
import { newEntry, newVault } from '../core/catalog';
import { importEntries, mergeEntries } from '../core/import';
import { preferredProfileEntry, profileValues, saveProfileValues } from '../core/profile';

describe('profiles and local imports', () => {
  it('shares vault entries while resolving profile-specific preferences', () => {
    const vault = newVault();
    const general = vault.profiles[0]!;
    const university = {
      id: 'university-test',
      name: 'University Applications',
      description: '',
      preferredEntryIds: [] as string[],
      documentIds: [] as string[],
    };
    vault.profiles.push(university);
    const personal = {
      ...newEntry('contact'),
      label: 'Personal',
      isDefault: true,
      values: { email: 'personal@example.test' },
    };
    const academic = {
      ...newEntry('contact'),
      label: 'Academic',
      values: { email: 'academic@example.test' },
      profileIds: [university.id],
    };
    vault.entries.push(personal, academic);
    university.preferredEntryIds.push(academic.id);
    expect(preferredProfileEntry(vault, 'contact', 'email')?.id).toBe(personal.id);
    vault.activeProfileId = university.id;
    expect(preferredProfileEntry(vault, 'contact', 'email')?.id).toBe(academic.id);
    vault.activeProfileId = general.id;
    expect(profileValues(vault).contact?.email).toBe('personal@example.test');
  });
  it('updates profile values without manufacturing missing details', () => {
    const vault = newVault();
    const original = profileValues(vault);
    saveProfileValues(vault, { ...original, personal: { ...original.personal, firstName: 'Ada' } }, original);
    expect(vault.entries).toHaveLength(1);
    expect(vault.entries[0]?.values).toEqual({ firstName: 'Ada' });
    expect(vault.onboardingComplete).toBe(true);
  });
  it('imports supported JSON entries without carrying over identifiers', () => {
    const entries = importEntries(
      JSON.stringify([
        {
          id: 'external-id',
          category: 'contact',
          label: 'Personal email',
          values: { email: 'a@example.test' },
        },
      ]),
      'profile.json',
    );
    expect(entries[0]?.values.email).toBe('a@example.test');
    expect(entries[0]?.id).not.toBe('external-id');
    expect(() =>
      importEntries(
        '[{"category":"contact","label":"Invalid","values":{"password":"secret"}}]',
        'profile.json',
      ),
    ).toThrow();
  });
  it('extracts literal resume contacts and links for user review', () => {
    const entries = importEntries('Ada Lovelace\nada@example.test\nhttps://github.com/example', 'resume.txt');
    expect(entries.some((entry) => entry.values.email === 'ada@example.test')).toBe(true);
    expect(entries.some((entry) => entry.values.githubUrl === 'https://github.com/example')).toBe(true);
    expect(entries.some((entry) => entry.values.firstName)).toBe(false);
  });
});

describe('merging imported information', () => {
  const entry = (
    category: Parameters<typeof newEntry>[0],
    label: string,
    values: Record<string, string>,
  ) => ({
    ...newEntry(category),
    label,
    values,
  });
  it('fills gaps in the main entry instead of adding a duplicate', () => {
    const vault = newVault();
    const main = { ...entry('contact', 'Contact details', { email: 'me@example.test' }), isDefault: true };
    vault.entries.push(main);
    const summary = mergeEntries(vault, [
      entry('contact', 'From resume', { email: 'me@example.test', phone: '+911234567890' }),
    ]);
    expect(summary).toEqual({ added: 0, updated: 1, unchanged: 0 });
    expect(vault.entries).toHaveLength(1);
    expect(main.values).toEqual({ email: 'me@example.test', phone: '+911234567890' });
  });
  it('keeps a differing value as a separate entry without overwriting', () => {
    const vault = newVault();
    vault.entries.push({
      ...entry('contact', 'Contact details', { email: 'old@example.test' }),
      isDefault: true,
    });
    const summary = mergeEntries(vault, [entry('contact', 'From resume', { email: 'new@example.test' })]);
    expect(summary.added).toBe(1);
    expect(vault.entries.map((item) => item.values.email)).toEqual(['old@example.test', 'new@example.test']);
    expect(vault.entries[1]!.isDefault).toBe(false);
  });
  it('treats education and experience as separate records by institution or organisation', () => {
    const vault = newVault();
    const job = entry('experience', 'Mythos', { organisation: 'Mythos', jobTitle: 'SDE Intern' });
    vault.entries.push(job);
    const summary = mergeEntries(vault, [
      entry('experience', 'Mythos', { organisation: 'mythos', workStart: '2026-05-01' }),
      entry('experience', 'Tokenistt', { organisation: 'Tokenistt', jobTitle: 'Co-founder & CPO' }),
    ]);
    expect(summary).toEqual({ added: 1, updated: 1, unchanged: 0 });
    expect(job.values.workStart).toBe('2026-05-01');
    expect(vault.entries).toHaveLength(2);
  });
  it('matches saved answers and custom fields by label and reports unchanged ones', () => {
    const vault = newVault();
    vault.entries.push(entry('answers', 'Hackathon achievements', { answer: '7x winner' }));
    const summary = mergeEntries(vault, [
      entry('answers', 'hackathon achievements', { answer: '7x winner' }),
      entry('custom', 'Year of study', { value: '4th year' }),
    ]);
    expect(summary).toEqual({ added: 1, updated: 0, unchanged: 1 });
    expect(vault.entries.find((item) => item.label === 'Year of study')?.isDefault).toBe(true);
  });
});

describe('documented example profile', () => {
  it('imports docs/profile.example.json without errors', async () => {
    const { readFile } = await import('node:fs/promises');
    const text = await readFile(new URL('../docs/profile.example.json', import.meta.url), 'utf8');
    const entries = importEntries(text, 'profile.example.json');
    expect(entries).toHaveLength(9);
    expect(entries.find((entry) => entry.category === 'experience')?.values.organisation).toBe(
      'Example Labs',
    );
  });
});
