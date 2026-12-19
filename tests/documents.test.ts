import { describe, expect, it } from 'vitest';
import { accepts, documentChoices, fieldDocumentPurpose, suggestedTags } from '../core/documents';
import type { FieldDescriptor, VaultDocument } from '../core/types';

const field = (label: string, extra: Partial<FieldDescriptor> = {}): FieldDescriptor => ({
  id: 'f1',
  signature: 's',
  tag: 'input',
  type: 'file',
  name: '',
  htmlId: '',
  label,
  placeholder: '',
  autocomplete: '',
  context: '',
  required: false,
  populated: false,
  pattern: '',
  maxLength: -1,
  options: [],
  supported: false,
  accept: '',
  ...extra,
});
let next = 0;
const doc = (name: string, extra: Partial<VaultDocument> = {}): VaultDocument => ({
  id: `d${++next}`,
  name,
  mime: name.endsWith('.png') ? 'image/png' : 'application/pdf',
  size: 1000,
  tags: suggestedTags(name),
  data: '',
  addedAt: next,
  ...extra,
});
const site = 'https://jobs.example';

describe('document attachment', () => {
  it('reads what an upload field asks for', () => {
    expect(fieldDocumentPurpose(field('Resume/CV'))).toBe('resume');
    expect(fieldDocumentPurpose(field('Upload your cover letter'))).toBe('cover');
    expect(fieldDocumentPurpose(field('Attach', { context: 'Curriculum vitae' }))).toBe('resume');
    expect(fieldDocumentPurpose(field('Profile photo'))).toBe('photo');
    expect(fieldDocumentPurpose(field('Supporting files'))).toBeUndefined();
  });

  it('tags uploads from their file names', () => {
    expect(suggestedTags('Aditya_Tiwari_CV.pdf')).toEqual(['resume']);
    expect(suggestedTags('Resume-2026.pdf')).toEqual(['resume']);
    expect(suggestedTags('cover_letter.pdf')).toEqual(['cover letter']);
    expect(suggestedTags('notes.pdf')).toEqual([]);
  });

  it('respects accept lists', () => {
    const pdf = doc('cv.pdf');
    expect(accepts('.pdf,.doc,.docx', pdf)).toBe(true);
    expect(accepts('.docx', pdf)).toBe(false);
    expect(accepts('application/pdf', pdf)).toBe(true);
    expect(accepts('image/*', pdf)).toBe(false);
    expect(accepts('', pdf)).toBe(true);
  });

  it('attaches the only resume directly', () => {
    const resume = doc('Ada_Resume.pdf');
    const cover = doc('Cover_Letter.pdf');
    const result = documentChoices(field('Resume'), [cover, resume], site);
    expect(result.auto?.id).toBe(resume.id);
    expect(result.choices[0]?.id).toBe(resume.id);
  });

  it('lets the user choose between several resumes', () => {
    const backend = doc('Resume_Backend.pdf');
    const data = doc('Resume_Data.pdf');
    const result = documentChoices(field('Resume'), [backend, data], site);
    expect(result.auto).toBeUndefined();
    expect(result.choices.map((item) => item.id)).toEqual([data.id, backend.id]);
  });

  it('reuses the resume chosen on the same site before', () => {
    const backend = doc('Resume_Backend.pdf', { usedOn: { [site]: 5 } });
    const data = doc('Resume_Data.pdf', { usedOn: { 'https://other.example': 9 } });
    const result = documentChoices(field('Resume'), [backend, data], site);
    expect(result.auto?.id).toBe(backend.id);
    expect(documentChoices(field('Resume'), [backend, data], 'https://new.example').auto).toBeUndefined();
  });

  it('never guesses for unlabelled uploads or wrong file types', () => {
    const resume = doc('Resume.pdf');
    expect(documentChoices(field('Supporting files'), [resume], site).auto).toBeUndefined();
    expect(documentChoices(field('Supporting files'), [resume], site).choices).toHaveLength(1);
    expect(documentChoices(field('Resume', { accept: '.docx' }), [resume], site).choices).toHaveLength(0);
    expect(documentChoices(field('Profile photo'), [resume, doc('Photo.png')], site).auto?.name).toBe(
      'Photo.png',
    );
  });
});
