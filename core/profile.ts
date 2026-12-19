import { newEntry } from './catalog';
import type { Category, VaultData, VaultEntry } from './types';

export function preferredProfileEntry(
  data: VaultData,
  category: Category,
  key?: string,
): VaultEntry | undefined {
  const profile = data.profiles.find((item) => item.id === data.activeProfileId);
  const entries = data.entries.filter(
    (entry) =>
      entry.category === category &&
      entry.sensitivity === 'normal' &&
      (!entry.profileIds.length || entry.profileIds.includes(data.activeProfileId)) &&
      (!key || !!entry.values[key]),
  );
  return (
    entries.find((entry) => profile?.preferredEntryIds.includes(entry.id)) ??
    entries.find((entry) => entry.profileIds.includes(data.activeProfileId) && entry.isDefault) ??
    entries.find((entry) => entry.isDefault) ??
    entries[0]
  );
}

export const profileSections = [
  {
    category: 'personal',
    title: 'About you',
    fields: ['firstName', 'lastName', 'middleName', 'preferredName', 'birthDate', 'nationality'],
  },
  { category: 'contact', title: 'Contact details', fields: ['email', 'collegeEmail', 'workEmail', 'phone'] },
  {
    category: 'address',
    title: 'Address',
    fields: ['address1', 'address2', 'city', 'state', 'postalCode', 'country'],
  },
  {
    category: 'education',
    title: 'Education',
    fields: ['institution', 'degree', 'specialisation', 'graduationDate', 'cgpa'],
  },
  {
    category: 'links',
    title: 'Professional links',
    fields: ['githubUrl', 'linkedinUrl', 'portfolioUrl', 'personalwebsiteUrl', 'leetcodeUrl'],
  },
  { category: 'experience', title: 'Work and skills', fields: ['organisation', 'jobTitle', 'skills'] },
  {
    category: 'answers',
    title: 'About yourself and job preferences',
    fields: [
      'summary',
      'careerObjectives',
      'currentCompensation',
      'expectedCompensation',
      'noticePeriod',
      'availability',
    ],
  },
] as const satisfies ReadonlyArray<{ category: Category; title: string; fields: readonly string[] }>;

export type ProfileValues = Partial<Record<Category, Record<string, string>>>;

export function profileValues(data: VaultData): ProfileValues {
  return Object.fromEntries(
    profileSections.map((section) => {
      return [
        section.category,
        Object.fromEntries(
          section.fields.map((key) => [
            key,
            preferredProfileEntry(data, section.category, key)?.values[key] ?? '',
          ]),
        ),
      ];
    }),
  );
}

export function saveProfileValues(data: VaultData, values: ProfileValues, original: ProfileValues): void {
  for (const section of profileSections) {
    const changes = section.fields.filter(
      (key) =>
        (values[section.category]?.[key] ?? '').trim() !== (original[section.category]?.[key] ?? '').trim(),
    );
    if (!changes.length) continue;
    for (const key of changes) {
      let entry =
        preferredProfileEntry(data, section.category, key) ?? preferredProfileEntry(data, section.category);
      if (!entry) {
        entry = { ...newEntry(section.category), label: section.title, isDefault: true };
        data.entries.push(entry);
      }
      const value = values[section.category]?.[key]?.trim();
      if (value) entry.values[key] = value;
      else delete entry.values[key];
      entry.updatedAt = Date.now();
    }
  }
  data.onboardingComplete = true;
}
