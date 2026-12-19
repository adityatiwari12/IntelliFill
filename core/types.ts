export type Category =
  | 'personal'
  | 'contact'
  | 'address'
  | 'education'
  | 'experience'
  | 'links'
  | 'answers'
  | 'payment'
  | 'custom';
export type Sensitivity = 'normal' | 'sensitive';
export type CustomDataType = 'text' | 'email' | 'url' | 'number' | 'date' | 'boolean';
export interface VaultEntry {
  id: string;
  category: Category;
  label: string;
  values: Record<string, string>;
  dataType?: CustomDataType;
  description: string;
  aliases: string[];
  tags: string[];
  profileIds: string[];
  sensitivity: Sensitivity;
  format: string;
  isDefault: boolean;
  updatedAt: number;
  lastUsedAt?: number;
}
export interface Profile {
  id: string;
  name: string;
  description: string;
  preferredEntryIds: string[];
  documentIds: string[];
}
export interface LearnedMapping {
  id: string;
  origin: string;
  signature: string;
  profileId: string;
  entryId: string;
  key: string;
  version: 1;
  confirmedAt: number;
  /** Value captured when this mapping was learned from what the user typed. */
  learnedValue?: string;
}
export interface VaultDocument {
  id: string;
  name: string;
  mime: string;
  size: number;
  tags: string[];
  data: string;
  addedAt: number;
  lastUsedAt?: number;
  /** When this document was last attached on each site, so the same choice is made there next time. */
  usedOn?: Record<string, number>;
}
export type ApplicationStatus =
  'Draft' | 'Applied' | 'Under review' | 'Interview' | 'Accepted' | 'Rejected' | 'Withdrawn';
export interface Application {
  id: string;
  organisation: string;
  website: string;
  type: string;
  submittedAt: string;
  profileId: string;
  documentId: string;
  status: ApplicationStatus;
  notes: string;
}
export interface VaultSettings {
  timeoutMinutes: number;
  theme: 'dark' | 'light' | 'system';
  highThreshold: number;
  mediumThreshold: number;
  historyEnabled: boolean;
}
export interface VaultData {
  version: 1;
  onboardingComplete?: boolean;
  entries: VaultEntry[];
  profiles: Profile[];
  activeProfileId: string;
  mappings: LearnedMapping[];
  documents: VaultDocument[];
  applications: Application[];
  settings: VaultSettings;
}
export interface FieldOption {
  label: string;
  value: string;
}
export interface FieldDescriptor {
  id: string;
  signature: string;
  tag: string;
  type: string;
  name: string;
  htmlId: string;
  label: string;
  placeholder: string;
  autocomplete: string;
  context: string;
  required: boolean;
  populated: boolean;
  pattern: string;
  maxLength: number;
  minLength?: number;
  min?: string;
  max?: string;
  step?: string;
  options: FieldOption[];
  supported: boolean;
  reason?: string;
  frameId?: number;
  /** Position of the card this field sits in, for repeated sections ("ExperienceDetails[1].company"). */
  repeat?: number;
  /** Upload fields only: the accept="" list. Present when IntelliFill may attach a document here. */
  accept?: string;
  multiple?: boolean;
}
export interface Candidate {
  entryId: string;
  key: string;
  label: string;
  category: Category;
  value: string;
  score: number;
  explanation: string;
  sensitive: boolean;
  compatible: boolean;
}
export interface ReviewField {
  field: FieldDescriptor;
  candidates: Candidate[];
  status: 'ready' | 'attention' | 'unsupported' | 'populated';
}
export interface ScanResult {
  id: string;
  tabId: number;
  origin: string;
  title: string;
  profileId: string;
  fields: ReviewField[];
  scannedAt: number;
}
export interface CapturedAnswer {
  fieldId: string;
  label: string;
  value: string;
}
export interface Selection {
  fieldId: string;
  entryId: string;
  key: string;
  overwrite: boolean;
  sensitiveConfirmed: boolean;
  remember: boolean;
}
export interface FillResult {
  fieldId: string;
  ok: boolean;
  reason?: string;
}
export interface Suggestion {
  value: string;
  /** Where the value comes from, e.g. "Contact details · College email". */
  source: string;
}
export interface ReportRow {
  fieldId: string;
  label: string;
  type: string;
  required: boolean;
  options: FieldOption[];
  /** filled: IntelliFill wrote it. suggested: needs one click. empty: nothing on file. failed: site refused. */
  state: 'filled' | 'suggested' | 'empty' | 'failed';
  value: string;
  suggestions: Suggestion[];
  /** Why IntelliFill chose the filled value: where it came from and how the field was understood. */
  why?: string;
  /** Frame that owns the field; 0 (or absent) is the top page. */
  frameId?: number;
  /** Upload fields: stored documents that fit, best first. */
  documents?: Array<{ id: string; name: string; detail: string }>;
}
export interface AutofillReport {
  filled: number;
  total: number;
  rows: ReportRow[];
}
export interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
  revision?: number;
}
