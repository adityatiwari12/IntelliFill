import type { Category, Profile, VaultData, VaultEntry } from './types';

export const categories: Record<Category, string> = {
  personal: 'Personal information',
  contact: 'Contact information',
  address: 'Addresses',
  education: 'Education',
  experience: 'Work experience',
  links: 'Professional links',
  answers: 'Application answers',
  payment: 'Payment references',
  custom: 'Custom fields',
};

export interface Definition {
  key: string;
  label: string;
  aliases: string[];
  autocomplete?: string;
}
const d = (key: string, label: string, aliases: string[], autocomplete?: string): Definition => ({
  key,
  label,
  aliases,
  autocomplete,
});
export const catalog: Record<Category, Definition[]> = {
  personal: [
    d('firstName', 'First name', ['given name', 'forename', 'fname'], 'given-name'),
    d('middleName', 'Middle name', ['additional name'], 'additional-name'),
    d('lastName', 'Last name', ['surname', 'family name', 'lname'], 'family-name'),
    d(
      'fullName',
      'Full name',
      [
        'applicant name',
        'legal name',
        'your name',
        'name',
        'candidate name',
        'full legal name',
        'name as per records',
        'name of the candidate',
        'name of candidate',
        'name of the applicant',
        'name of applicant',
        'student name',
        'name of the student',
        'name of student',
      ],
      'name',
    ),
    d(
      'preferredName',
      'Preferred name',
      ['nickname', 'what should we call you', 'name you go by'],
      'nickname',
    ),
    d('birthDate', 'Date of birth', ['dob', 'birthday'], 'bday'),
    d('nationality', 'Nationality', ['citizenship']),
    d('residenceCountry', 'Country of residence', ['resident country']),
    d('languages', 'Languages', ['language proficiency']),
  ],
  contact: [
    d(
      'email',
      'Email',
      ['email address', 'e-mail', 'e-mail address', 'mail id', 'email id', 'mail', 'personal email'],
      'email',
    ),
    d('collegeEmail', 'College email', [
      'college email',
      'university email',
      'institute email',
      'institutional email',
      'student email',
      'academic email',
      'college email id',
      'college mail id',
      'edu email',
    ]),
    d('workEmail', 'Work email', [
      'work email',
      'office email',
      'business email',
      'company email',
      'corporate email',
    ]),
    d(
      'phone',
      'Phone number',
      [
        'phone',
        'mobile',
        'mobile number',
        'mobile no',
        'phone no',
        'telephone',
        'telephone number',
        'contact number',
        'contact no',
        'cell phone',
        'cell number',
        'whatsapp',
        'whatsapp number',
      ],
      'tel',
    ),
  ],
  address: [
    d('address1', 'Street address', ['address line 1', 'street', 'address'], 'address-line1'),
    d('address2', 'Address line 2', ['apartment', 'suite', 'unit'], 'address-line2'),
    d(
      'city',
      'City',
      [
        'town',
        'locality',
        'current location',
        'current city',
        'present location',
        'city of residence',
        'where do you live',
      ],
      'address-level2',
    ),
    d('state', 'State / province', ['region', 'province', 'state'], 'address-level1'),
    d('postalCode', 'Postal code', ['zip', 'zip code', 'pincode', 'post code'], 'postal-code'),
    d('country', 'Country', ['country name'], 'country-name'),
  ],
  education: [
    d('institution', 'Institution', [
      'school',
      'university',
      'college',
      'institution attended',
      'school name',
      'university name',
      'college name',
      'name of college',
      'name of the college',
      'institute name',
      'name of institute',
      'institution name',
      'where do you study',
    ]),
    d('degree', 'Degree', ['qualification', 'degree level', 'course', 'course name', 'program', 'programme']),
    d('specialisation', 'Specialisation', [
      'major',
      'field of study',
      'discipline',
      'branch',
      'stream',
      'department',
      'specialization',
    ]),
    d('educationStart', 'Education start date', [
      'enrollment date',
      'admission date',
      'start of course',
      'course start date',
    ]),
    d('graduationDate', 'Graduation date', [
      'graduation year',
      'expected graduation',
      'year of graduation',
      'end of course',
      'course end date',
      'date of completion',
      'completion date',
    ]),
    d('cgpa', 'CGPA', ['gpa', 'grade point average']),
    d('gradingScale', 'Grading scale', ['gpa scale']),
    d('percentage', 'Percentage', ['marks percentage']),
    d('academicAchievements', 'Academic achievements', ['honors', 'academic awards']),
    d('coursework', 'Relevant coursework', ['courses']),
  ],
  experience: [
    d(
      'organisation',
      'Organisation',
      ['company', 'employer', 'current employer', 'organization', 'company name', 'current organisation'],
      'organization',
    ),
    d('jobTitle', 'Job title', ['position', 'role', 'designation'], 'organization-title'),
    d('employmentType', 'Employment type', ['job type']),
    d('workLocation', 'Work location', ['office location']),
    d('workStart', 'Employment start date', ['date joined', 'date of joining', 'joining date']),
    d('workEnd', 'Employment end date', [
      'last working date',
      'date of relieving',
      'relieving date',
      'date of leaving',
      'leaving date',
    ]),
    d('responsibilities', 'Responsibilities', ['job duties']),
    d('achievements', 'Achievements', ['accomplishments']),
    d('skills', 'Skills', ['technical skills', 'competencies']),
    d('currentEmployment', 'Current employment', [
      'currently employed',
      'currently working here',
      'i currently work here',
    ]),
  ],
  links: [
    'GitHub',
    'LinkedIn',
    'Portfolio',
    'Personal website',
    'X',
    'LeetCode',
    'HackerRank',
    'ResearchGate',
    'Google Scholar',
  ].flatMap((name) => {
    const key = name.toLowerCase().replaceAll(' ', '');
    return [
      d(`${key}Url`, `${name} URL`, [
        name,
        `${name} profile`,
        `${name} link`,
        ...(name === 'GitHub'
          ? ['public code repositories', 'open source contributions', 'code repository']
          : []),
      ]),
      d(`${key}Username`, `${name} username`, [`${name} handle`, `${name} user id`]),
    ];
  }),
  answers: [
    d('summary', 'Professional summary', ['about yourself', 'professional introduction']),
    d('shortBio', 'Short biography', ['short bio']),
    d('longBio', 'Long biography', ['biography', 'long bio']),
    d('careerObjectives', 'Career objectives', ['career goals']),
    d('noticePeriod', 'Notice period', [
      'notice',
      'available to join',
      'time to join',
      'joining time',
      'days to join',
    ]),
    d('availability', 'Availability', ['available to start']),
    d('workAuthorisation', 'Work authorisation', ['work authorization', 'eligible to work']),
    d('preferredLocations', 'Preferred locations', ['location preference']),
    d('expectedCompensation', 'Expected compensation', [
      'expected salary',
      'salary expectations',
      'expected ctc',
      'expected stipend',
    ]),
    d('currentCompensation', 'Current compensation', [
      'current salary',
      'current ctc',
      'present salary',
      'current stipend',
      'ctc',
    ]),
    d('answer', 'Saved answer', []),
  ],
  payment: [d('cardReference', 'Masked card reference', [])],
  custom: [d('value', 'Value', [])],
};
export function newEntry(category: Category): VaultEntry {
  return {
    id: crypto.randomUUID(),
    category,
    label: '',
    values: {},
    description: '',
    aliases: [],
    tags: [],
    profileIds: [],
    sensitivity: category === 'payment' ? 'sensitive' : 'normal',
    format: '',
    isDefault: false,
    updatedAt: Date.now(),
  };
}
export function newVault(): VaultData {
  const profiles: Profile[] = ['My information'].map((name) => ({
    id: crypto.randomUUID(),
    name,
    description: '',
    preferredEntryIds: [],
    documentIds: [],
  }));
  return {
    version: 1,
    entries: [],
    profiles,
    activeProfileId: profiles[0]!.id,
    mappings: [],
    documents: [],
    applications: [],
    settings: {
      timeoutMinutes: 15,
      theme: 'dark',
      highThreshold: 95,
      mediumThreshold: 70,
      historyEnabled: false,
    },
  };
}
