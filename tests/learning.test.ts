import { describe, expect, it } from 'vitest';
import { newEntry, newVault } from '../core/catalog';
import { learnAnswer } from '../core/learning';
import {
  fieldSignature,
  formatValue,
  identifyField,
  manualCandidates,
  rankCandidates,
  reviewField,
} from '../core/matching';
import type { FieldDescriptor, VaultData } from '../core/types';

const SITE = 'https://apply.example.test';
const OTHER = 'https://other.example.test';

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
function withPersonalEmail(): VaultData {
  const vault = newVault();
  vault.entries.push({
    ...newEntry('contact'),
    label: 'Contact information',
    isDefault: true,
    values: { email: 'me@gmail.test' },
  });
  return vault;
}
const top = (input: FieldDescriptor, vault: VaultData, origin = SITE) =>
  rankCandidates(input, vault, origin)[0];

describe('email purposes', () => {
  it('identifies college and work email fields, even as plain text inputs', () => {
    expect(identifyField(field({ label: 'College Email ID' }))?.key).toBe('collegeEmail');
    expect(identifyField(field({ type: 'email', label: 'University email address' }))?.key).toBe(
      'collegeEmail',
    );
    expect(identifyField(field({ type: 'email', label: 'Work email' }))?.key).toBe('workEmail');
    expect(identifyField(field({ type: 'email', label: 'Email' }))?.key).toBe('email');
    expect(identifyField(field({ label: 'Email ID' }))?.key).toBe('email');
  });
  it('fills the college email where asked and the personal one everywhere else', () => {
    const vault = withPersonalEmail();
    vault.entries[0]!.values.collegeEmail = 'me@college.edu';
    const college = reviewField(field({ type: 'email', label: 'Student email' }), vault, SITE);
    expect(college.candidates[0]?.value).toBe('me@college.edu');
    expect(college.status).toBe('ready');
    const generic = reviewField(field({ type: 'email', label: 'Email address' }), vault, SITE);
    expect(generic.candidates[0]?.value).toBe('me@gmail.test');
    expect(generic.status).toBe('ready');
  });
  it('recognises an academic address by its domain when the entry is unlabelled', () => {
    const vault = withPersonalEmail();
    vault.entries.push({ ...newEntry('contact'), label: 'Other', values: { email: 'me@iitd.ac.in' } });
    expect(top(field({ type: 'email', label: 'Institute email' }), vault)?.value).toBe('me@iitd.ac.in');
    expect(top(field({ type: 'email', label: 'Email' }), vault)?.value).toBe('me@gmail.test');
  });
});

describe('learning from typed answers', () => {
  it('stores a college email the vault did not have, without touching the personal one', () => {
    const vault = withPersonalEmail();
    const input = field({ type: 'email', label: 'College email' });
    expect(learnAnswer(vault, SITE, input, 'me@college.edu')).toMatchObject({ kind: 'added' });
    expect(vault.entries).toHaveLength(1);
    expect(vault.entries[0]!.values).toEqual({ email: 'me@gmail.test', collegeEmail: 'me@college.edu' });
    expect(top(field({ type: 'email', label: 'University email' }), vault, OTHER)?.value).toBe(
      'me@college.edu',
    );
  });
  it('learns into an empty vault so the next form can be filled', () => {
    const vault = newVault();
    learnAnswer(vault, SITE, field({ label: 'First name', autocomplete: 'given-name' }), 'Ada');
    learnAnswer(vault, SITE, field({ type: 'email', label: 'Email' }), 'ada@example.test');
    const review = reviewField(field({ label: 'Given name' }), vault, OTHER);
    expect(review.candidates[0]?.value).toBe('Ada');
    expect(review.status).toBe('ready');
    expect(reviewField(field({ type: 'email', label: 'E-mail' }), vault, OTHER).status).toBe('ready');
  });
  it('corrects a just-learned value in place instead of creating duplicates', () => {
    const vault = newVault();
    const input = field({ label: 'Roll number' });
    learnAnswer(vault, SITE, input, '21CS1');
    expect(learnAnswer(vault, SITE, input, '21CS10')).toMatchObject({ kind: 'updated' });
    expect(vault.entries).toHaveLength(1);
    expect(vault.entries[0]!.values.value).toBe('21CS10');
    expect(vault.mappings).toHaveLength(1);
    const name = field({ label: 'First name', autocomplete: 'given-name' });
    learnAnswer(vault, SITE, name, 'Adq');
    learnAnswer(vault, SITE, name, 'Ada');
    expect(vault.entries.filter((entry) => entry.category === 'personal')).toHaveLength(1);
    expect(top(field({ label: 'First name' }), vault, OTHER)?.value).toBe('Ada');
  });
  it('remembers an existing value without saving it again', () => {
    const vault = withPersonalEmail();
    expect(learnAnswer(vault, SITE, field({ type: 'email', label: 'Mail' }), 'me@gmail.test')).toMatchObject({
      kind: 'known',
    });
    expect(vault.entries).toHaveLength(1);
  });
  it('keeps a site-specific variant without displacing the main value elsewhere', () => {
    const vault = newVault();
    vault.entries.push({
      ...newEntry('personal'),
      label: 'Personal information',
      isDefault: true,
      values: { firstName: 'Ada' },
    });
    const input = field({ label: 'First name', autocomplete: 'given-name' });
    expect(learnAnswer(vault, SITE, input, 'Augusta')).toMatchObject({ kind: 'added' });
    expect(vault.entries).toHaveLength(2);
    expect(top(input, vault, SITE)?.value).toBe('Augusta');
    const elsewhere = reviewField(input, vault, OTHER);
    expect(elsewhere.candidates[0]?.value).toBe('Ada');
    expect(elsewhere.status).toBe('ready');
  });
  it('links reworded questions to an answer already on file', () => {
    const vault = newVault();
    learnAnswer(vault, SITE, field({ label: 'Roll number' }), '21CS10');
    expect(learnAnswer(vault, OTHER, field({ label: 'Enrollment no.' }), '21CS10')).toMatchObject({
      kind: 'known',
    });
    expect(vault.entries).toHaveLength(1);
    expect(vault.entries[0]!.aliases).toContain('Enrollment no.');
    expect(top(field({ label: 'Enrollment no.' }), vault, 'https://third.example.test')?.value).toBe(
      '21CS10',
    );
  });
});

describe('question-style application forms', () => {
  function profile(): VaultData {
    const vault = newVault();
    vault.entries.push(
      {
        ...newEntry('personal'),
        label: 'About you',
        isDefault: true,
        values: { firstName: 'Aditya', lastName: 'Tiwari' },
      },
      {
        ...newEntry('contact'),
        label: 'Contact details',
        isDefault: true,
        values: { email: 'me@gmail.test', phone: '+919876543210' },
      },
    );
    return vault;
  }
  it('fills full name, email and phone asked as questions', () => {
    const vault = profile();
    const name = reviewField(
      field({ label: 'What is your full name?*', placeholder: 'Your full name*' }),
      vault,
      SITE,
    );
    expect(name.candidates[0]?.value).toBe('Aditya Tiwari');
    expect(name.status).toBe('ready');
    const email = reviewField(
      field({ type: 'email', label: 'What is your email address?*', placeholder: 'olivia@manatal.com' }),
      vault,
      SITE,
    );
    expect(email.candidates[0]?.value).toBe('me@gmail.test');
    expect(email.status).toBe('ready');
    const phone = reviewField(
      field({ type: 'tel', label: 'Phone number (WhatsApp preferred)', placeholder: 'Enter a phone number' }),
      vault,
      SITE,
    );
    expect(phone.candidates[0]?.value).toBe('+919876543210');
    expect(phone.status).toBe('ready');
    for (const label of [
      'Please enter your first name',
      "What's your last name?",
      'Your email ID',
      'Kindly provide your mobile number',
    ])
      expect(reviewField(field({ label }), vault, SITE).status, label).toBe('ready');
  });
  it('splits a stored full name when a form asks for first and last name', () => {
    const vault = newVault();
    vault.entries.push({
      ...newEntry('personal'),
      label: 'About you',
      values: { fullName: 'Aditya Kumar Tiwari' },
    });
    expect(top(field({ label: 'First name' }), vault)?.value).toBe('Aditya');
    expect(top(field({ label: 'Last name' }), vault)?.value).toBe('Tiwari');
  });
});

describe('student application forms', () => {
  function student(): VaultData {
    const vault = newVault();
    vault.entries.push(
      {
        ...newEntry('personal'),
        label: 'Personal information',
        isDefault: true,
        values: { firstName: 'Aarav', lastName: 'Sharma', birthDate: '2004-08-15' },
      },
      {
        ...newEntry('contact'),
        label: 'Contact information',
        isDefault: true,
        values: { email: 'aarav@example.test', phone: '+919876543210' },
      },
    );
    return vault;
  }
  it('fills date of birth without an extra confirmation', () => {
    const dob = reviewField(field({ type: 'date', label: 'Date of Birth', name: 'dob' }), student(), SITE);
    expect(dob.candidates[0]?.value).toBe('2004-08-15');
    expect(dob.candidates[0]?.sensitive).toBe(false);
    expect(dob.status).toBe('ready');
  });
  it('never offers a phone number or email for a free-text question', () => {
    const why = field({
      type: 'textarea',
      tag: 'textarea',
      label: 'Why do you want to intern with us?',
      name: 'why_us',
      htmlId: 'why',
    });
    const keys = rankCandidates(why, student(), SITE).map((candidate) => candidate.key);
    expect(keys).not.toContain('phone');
    expect(keys).not.toContain('email');
  });
});

describe('Indian college form wording', () => {
  function college(): VaultData {
    const vault = newVault();
    vault.entries.push(
      {
        ...newEntry('education'),
        label: 'B.Tech',
        isDefault: true,
        values: { institution: 'Example Institute', specialisation: 'Computer Science' },
      },
      {
        ...newEntry('experience'),
        label: 'Past internship',
        isDefault: true,
        values: { organisation: 'Past Co', currentEmployment: 'No' },
      },
    );
    return vault;
  }
  it('treats college name and branch as exact matches', () => {
    for (const label of ['College name', 'Name of college', 'Institute name'])
      expect(reviewField(field({ label }), college(), SITE).status, label).toBe('ready');
    for (const label of ['Branch', 'Stream', 'Branch / Major'])
      expect(reviewField(field({ label }), college(), SITE).candidates[0]?.value, label).toBe(
        'Computer Science',
      );
    expect(reviewField(field({ label: 'Branch' }), college(), SITE).status).toBe('ready');
  });
  it('recognises "name of the candidate" style labels', () => {
    const vault = newVault();
    vault.entries.push({ ...newEntry('personal'), label: 'You', values: { fullName: 'Aarav Sharma' } });
    for (const label of ['Name of the candidate', 'Student name', 'Name of applicant'])
      expect(reviewField(field({ label }), vault, SITE).status, label).toBe('ready');
  });
  it('does not offer a past employer as the current one', () => {
    expect(rankCandidates(field({ label: 'Current company' }), college(), SITE)).toEqual([]);
    expect(rankCandidates(field({ label: 'Company name' }), college(), SITE)[0]?.value).toBe('Past Co');
  });
});

describe('repeated experience and education cards', () => {
  function jobs(): VaultData {
    const vault = newVault();
    vault.entries.push(
      {
        ...newEntry('experience'),
        label: 'Older',
        values: { organisation: 'Older Co', jobTitle: 'Volunteer', workStart: '2024-01-01' },
      },
      {
        ...newEntry('experience'),
        label: 'Newest',
        values: { organisation: 'Newest Co', jobTitle: 'Intern', workStart: '2026-05-01' },
      },
      {
        ...newEntry('experience'),
        label: 'Middle',
        values: { organisation: 'Middle Co', jobTitle: 'Founder', workStart: '2025-02-01' },
      },
    );
    return vault;
  }
  const card = (index: number, label: string, key: string) =>
    field({ label, name: `ExperienceDetails[${index}].${key}`, htmlId: `${key}_${index}`, repeat: index });
  it('fills card n with the n-th most recent record, ready without review', () => {
    const companies = [0, 1, 2].map((index) =>
      reviewField(card(index, 'Company Name', 'companyName'), jobs(), SITE),
    );
    expect(companies.map((item) => item.candidates[0]?.value)).toEqual([
      'Newest Co',
      'Middle Co',
      'Older Co',
    ]);
    expect(companies.every((item) => item.status === 'ready')).toBe(true);
    expect(reviewField(card(1, 'Job Title', 'designation'), jobs(), SITE).candidates[0]?.value).toBe(
      'Founder',
    );
  });
  it("offers only the card's own record for manual and semantic picks", () => {
    const offered = manualCandidates(card(2, 'Organisation', 'companyName'), jobs()).map(
      (item) => item.value,
    );
    expect(offered).toContain('Older Co');
    expect(offered).not.toContain('Newest Co');
  });
  it('leaves a card empty when there are more cards than records', () => {
    expect(reviewField(card(3, 'Company Name', 'companyName'), jobs(), SITE).candidates).toEqual([]);
  });
  it('still asks for review when a field is not in a card', () => {
    expect(reviewField(field({ label: 'Company Name' }), jobs(), SITE).status).toBe('attention');
  });
});

describe('dates written like the page example', () => {
  it('follows a day-month-year placeholder for job and course dates', () => {
    const example = (placeholder: string) => field({ label: 'Date of Joining', placeholder });
    expect(formatValue('2026-05-01', example('16 June 2014'), 'workStart')).toBe('1 May 2026');
    expect(formatValue('2026-05-01', example('16-Jun-2014'), 'workEnd')).toBe('1-May-2026');
    expect(formatValue('2027-06-30', example('June 16, 2014'), 'graduationDate')).toBe('June 30, 2027');
    expect(formatValue('2027-06-30', example('Jun 2014'), 'educationStart')).toBe('Jun 2027');
    expect(formatValue('2026-05-01', example('Pick a date'), 'workStart')).toBe('2026-05-01');
  });
  it('maps joining, relieving and course wording', () => {
    const vault = newVault();
    vault.entries.push(
      { ...newEntry('experience'), label: 'Job', values: { workStart: '2026-05-01', workEnd: '2026-08-31' } },
      {
        ...newEntry('education'),
        label: 'B.Tech',
        values: { degree: 'B.Tech', graduationDate: '2027-06-30' },
      },
    );
    const top = (label: string) => rankCandidates(field({ label }), vault, SITE)[0]?.key;
    expect(top('Date of Joining')).toBe('workStart');
    expect(top('Date of Relieving')).toBe('workEnd');
    expect(top('End of Course')).toBe('graduationDate');
    expect(top('Course')).toBe('degree');
  });
});

describe('repeated cards stay in their own section', () => {
  it('does not put a job location into the education card', () => {
    const vault = newVault();
    vault.entries.push(
      { ...newEntry('experience'), label: 'Job', values: { workLocation: 'Remote' } },
      { ...newEntry('education'), label: 'B.Tech', values: { institution: 'Example Institute' } },
    );
    const location = field({ label: 'Location', name: 'EducationDetails[0].location', repeat: 0 });
    expect(rankCandidates(location, vault, SITE)).toEqual([]);
    const job = field({ label: 'Location', name: 'ExperienceDetails[0].location', repeat: 0 });
    expect(rankCandidates(job, vault, SITE)[0]?.value).toBe('Remote');
  });
  it('reads "Current Location" as the city', () => {
    const vault = newVault();
    vault.entries.push({ ...newEntry('address'), label: 'Home', values: { city: 'Indore' } });
    expect(reviewField(field({ label: 'Current Location *' }), vault, SITE).candidates[0]?.value).toBe(
      'Indore',
    );
  });
});

describe('date-picker text fields', () => {
  it('never puts a non-date value into a course start date', () => {
    const vault = newVault();
    vault.entries.push({ ...newEntry('education'), label: 'B.Tech', values: { degree: 'B.Tech' } });
    const start = field({ label: 'Start of Course', name: 'EducationDetails[0].dateOfJoining', repeat: 0 });
    expect(rankCandidates(start, vault, SITE)).toEqual([]);
  });
});

describe('salary fields', () => {
  it('learns current and expected salary and refills them next time', () => {
    const vault = newVault();
    learnAnswer(vault, SITE, field({ label: 'Current Salary *', name: 'currentSalary.amount' }), '25,000');
    learnAnswer(vault, SITE, field({ label: 'Expected Salary *', name: 'expectedSalary.amount' }), '40,000');
    const current = reviewField(field({ label: 'Current CTC' }), vault, OTHER);
    const expected = reviewField(field({ label: 'Expected CTC' }), vault, OTHER);
    expect([current.candidates[0]?.value, current.status]).toEqual(['25,000', 'ready']);
    expect([expected.candidates[0]?.value, expected.status]).toEqual(['40,000', 'ready']);
  });
});

describe('learned labels', () => {
  it('drops the required marker from a new saved question', () => {
    const vault = newVault();
    learnAnswer(vault, SITE, field({ label: 'Hostel room number *' }), 'B-204');
    expect(vault.entries.at(-1)?.label).toBe('Hostel room number');
  });
});

describe('fields that ask for a number', () => {
  function student(): VaultData {
    const vault = newVault();
    vault.entries.push(
      { ...newEntry('personal'), label: 'You', values: { firstName: 'Aarav', lastName: 'Sharma' } },
      { ...newEntry('answers'), label: 'Answers', values: { noticePeriod: '2 weeks' } },
      {
        ...newEntry('answers'),
        label: 'Leadership experience',
        values: { answer: 'Vice chair of the IEEE student branch for two years.' },
      },
    );
    return vault;
  }
  it('offers no text answers to "Experience (in years)"', () => {
    expect(rankCandidates(field({ label: 'Experience (in years)' }), student(), SITE)).toEqual([]);
  });
  it('turns a notice period into days for "Available to join (in days)"', () => {
    const days = reviewField(
      field({ type: 'number', label: 'Available To Join (in days) *' }),
      student(),
      SITE,
    );
    expect([days.candidates[0]?.value, days.status]).toEqual(['14', 'ready']);
    expect(formatValue('Immediately', field({ label: 'Joining time (in days)' }), 'noticePeriod')).toBe('0');
    expect(formatValue('within one month', field({ label: 'Notice (in days)' }), 'noticePeriod')).toBe('30');
  });
  it('does not offer the first name for a middle name', () => {
    expect(rankCandidates(field({ label: 'Middle Name' }), student(), SITE)).toEqual([]);
  });
});

describe('one-line boxes', () => {
  it('gets no paragraph answers from a loose wording match', () => {
    const vault = newVault();
    vault.entries.push({
      ...newEntry('answers'),
      label: 'Certifications',
      values: {
        answer:
          'Google Project Management; UiPath Automation Diploma; AWS Cloud Practitioner; IBM Data Analyst',
      },
    });
    expect(rankCandidates(field({ label: 'Location' }), vault, SITE)).toEqual([]);
    expect(rankCandidates(field({ label: 'Certifications' }), vault, SITE)[0]?.key).toBe('answer');
  });
});

describe('learning under a machine-made label', () => {
  it('does not save an answer whose only label is the field name or id', () => {
    for (const unnamed of [
      field({ name: 'rec-form_249691000000003169', label: 'rec-form_249691000000003169' }),
      field({ htmlId: 'inputId', label: 'inputId' }),
    ]) {
      const vault = newVault();
      expect(learnAnswer(vault, SITE, unnamed, '2013-D, Sudama Nagar')).toBe(false);
      expect(vault.entries).toHaveLength(0);
      expect(vault.mappings).toHaveLength(0);
    }
  });

  it('still learns a recognised field named only by its name attribute', () => {
    const vault = newVault();
    const email = field({ name: 'email', label: 'email' });
    expect(learnAnswer(vault, SITE, email, 'me@example.com')).not.toBe(false);
  });
});
