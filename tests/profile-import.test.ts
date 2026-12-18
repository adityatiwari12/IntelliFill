import { describe, expect, it } from 'vitest';
import { newEntry, newVault } from '../core/catalog';
import { importEntries } from '../core/import';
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
