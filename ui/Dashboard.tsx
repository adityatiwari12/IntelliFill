import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { browser } from 'wxt/browser';
import {
  ArrowDownToLine,
  ArrowRight,
  BookOpen,
  BriefcaseBusiness,
  Check,
  ChevronRight,
  CircleHelp,
  Command,
  Copy,
  FileText,
  Fingerprint,
  FolderOpen,
  History,
  KeyRound,
  LayoutGrid,
  Link2,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { catalog, categories, newEntry } from '../core/catalog';
import { decodeBytes, encodeBytes } from '../core/crypto';
import { rpc } from '../core/rpc';
import { importEntries, mergeEntries } from '../core/import';
import type { Application, ApplicationStatus, Category, VaultEntry } from '../core/types';
import { Brand, download, Empty, ErrorNotice, Unlock } from './components';
import { useVault, type VaultController } from './useVault';
import { QuickProfile } from './QuickProfile';
import { suggestedTags } from '../core/documents';

const navigation = [
  { name: 'Overview', icon: LayoutGrid },
  { name: 'Personal Vault', icon: Fingerprint },
  { name: 'Documents', icon: FolderOpen },
  { name: 'Saved Answers', icon: BookOpen },
  { name: 'Learned Mappings', icon: Link2 },
  { name: 'Application History', icon: History },
  { name: 'Settings', icon: Settings2 },
] as const;
type Page = (typeof navigation)[number]['name'];
const statuses: ApplicationStatus[] = [
  'Draft',
  'Applied',
  'Under review',
  'Interview',
  'Accepted',
  'Rejected',
  'Withdrawn',
];

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="modal-backdrop" />
        <Dialog.Content className="modal" aria-describedby={undefined}>
          <div className="modal-title">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close className="icon-button" aria-label="Close">
              <X size={18} />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function SectionHeading({
  title,
  detail,
  children,
}: {
  title: string;
  detail: string;
  children?: ReactNode;
}) {
  return (
    <header className="page-heading">
      <div>
        <h1>{title}</h1>
        <p>{detail}</p>
      </div>
      <div className="row">{children}</div>
    </header>
  );
}
function EntryEditor({
  entry,
  vault,
  close,
}: {
  entry: VaultEntry;
  vault: VaultController;
  close: () => void;
}) {
  const [draft, setDraft] = useState(structuredClone(entry));
  const [error, setError] = useState('');
  const change = (patch: Partial<VaultEntry>) => setDraft((previous) => ({ ...previous, ...patch }));
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.label.trim() || !Object.values(draft.values).some((value) => value.trim())) {
      setError('Enter a label and at least one value.');
      return;
    }
    if (
      await vault.update((data) => {
        const index = data.entries.findIndex((item) => item.id === draft.id);
        const item = { ...draft, label: draft.label.trim(), updatedAt: Date.now() };
        if (index === -1) data.entries.push(item);
        else data.entries[index] = item;
      })
    )
      close();
  }
  return (
    <Modal
      title={
        vault.data?.entries.some((item) => item.id === draft.id) ? 'Edit vault entry' : 'New vault entry'
      }
      onClose={close}
    >
      <form className="editor-form" onSubmit={(event) => void submit(event)}>
        <div className="form-grid">
          <label>
            Category
            <select
              value={draft.category}
              onChange={(event) =>
                change({
                  category: event.target.value as Category,
                  values: {},
                  sensitivity: event.target.value === 'payment' ? 'sensitive' : draft.sensitivity,
                })
              }
            >
              {Object.entries(categories).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Entry label
            <input
              value={draft.label}
              onChange={(event) => change({ label: event.target.value })}
              placeholder="e.g. Personal contact"
              autoFocus
              required
            />
          </label>
        </div>
        <div className="form-grid">
          {catalog[draft.category].map((def) => (
            <label
              key={def.key}
              className={draft.category === 'answers' || draft.category === 'custom' ? 'full' : ''}
            >
              {def.label}
              {draft.category === 'answers' || draft.category === 'custom' ? (
                <textarea
                  value={draft.values[def.key] ?? ''}
                  rows={3}
                  onChange={(event) => change({ values: { ...draft.values, [def.key]: event.target.value } })}
                />
              ) : (
                <input
                  value={draft.values[def.key] ?? ''}
                  type={def.key === 'birthDate' ? 'date' : 'text'}
                  onChange={(event) => change({ values: { ...draft.values, [def.key]: event.target.value } })}
                  placeholder={def.key === 'cardReference' ? 'Visa •••• 1234' : undefined}
                />
              )}
            </label>
          ))}
          {draft.category === 'custom' && (
            <label>
              Data type
              <select
                value={draft.dataType ?? 'text'}
                onChange={(event) => change({ dataType: event.target.value as VaultEntry['dataType'] })}
              >
                <option value="text">Text</option>
                <option value="email">Email</option>
                <option value="url">URL</option>
                <option value="number">Number</option>
                <option value="date">Date</option>
                <option value="boolean">Boolean</option>
              </select>
            </label>
          )}
        </div>
        <div className="divider" />
        <label>
          Description
          <input
            value={draft.description}
            onChange={(event) => change({ description: event.target.value })}
          />
        </label>
        <div className="form-grid">
          <label>
            Alternative names (comma-separated)
            <input
              value={draft.aliases.join(', ')}
              onChange={(event) =>
                change({ aliases: event.target.value.split(',').map((value) => value.trimStart()) })
              }
            />
          </label>
          <label>
            Tags (comma-separated)
            <input
              value={draft.tags.join(', ')}
              onChange={(event) =>
                change({ tags: event.target.value.split(',').map((value) => value.trimStart()) })
              }
            />
          </label>
          <label>
            Sensitivity
            <select
              value={draft.sensitivity}
              onChange={(event) => change({ sensitivity: event.target.value as VaultEntry['sensitivity'] })}
            >
              <option value="normal">Standard</option>
              <option value="sensitive">Sensitive — confirm before filling</option>
            </select>
          </label>
          <label>
            Expected format
            <input
              value={draft.format}
              onChange={(event) => change({ format: event.target.value })}
              placeholder="e.g. ISO date"
            />
          </label>
        </div>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={draft.isDefault}
            onChange={(event) => change({ isDefault: event.target.checked })}
          />{' '}
          Prefer this entry by default
        </label>
        <ErrorNotice message={error || vault.error} />
        <div className="modal-actions">
          <button className="button" type="button" onClick={close}>
            Cancel
          </button>
          <button className="button primary" disabled={vault.busy}>
            Save entry
          </button>
        </div>
      </form>
    </Modal>
  );
}
function VaultEntries({ vault, answers = false }: { vault: VaultController; answers?: boolean }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | 'all'>('all');
  const [editing, setEditing] = useState<VaultEntry>();
  const [reveal, setReveal] = useState<string>();
  const [notice, setNotice] = useState('');
  const [imported, setImported] = useState<VaultEntry[]>();
  async function readImport(file?: File) {
    if (!file) return;
    try {
      if (file.size > 1_000_000) throw new Error('Choose a file under 1 MB.');
      setImported(importEntries(await file.text(), file.name));
    } catch (error) {
      setNotice((error as Error).message);
    }
  }
  const entries = vault.data!.entries.filter(
    (entry) =>
      (!answers || entry.category === 'answers') &&
      (category === 'all' || category === entry.category) &&
      `${entry.label} ${entry.description} ${entry.aliases.join(' ')} ${entry.tags.join(' ')} ${entry.sensitivity === 'normal' ? Object.values(entry.values).join(' ') : ''}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return (
    <>
      <SectionHeading
        title={answers ? 'Saved Answers' : 'Personal Vault'}
        detail={
          answers
            ? 'Reusable responses for applications and questionnaires.'
            : 'Manage your encrypted personal knowledge.'
        }
      >
        {!answers && (
          <label className="button file-button">
            <Upload size={16} /> Import
            <input
              type="file"
              accept=".json,.txt"
              onChange={(event) => {
                void readImport(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </label>
        )}
        <button
          className="button primary"
          onClick={() =>
            setEditing(newEntry(answers ? 'answers' : category === 'all' ? 'personal' : category))
          }
        >
          <Plus size={16} /> Add entry
        </button>
      </SectionHeading>
      <div className="toolbar">
        <div className="search-box grow">
          <Search size={16} />
          <input
            placeholder="Search your vault…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        {!answers && (
          <select
            aria-label="Filter category"
            value={category}
            onChange={(event) => setCategory(event.target.value as Category | 'all')}
          >
            <option value="all">All categories</option>
            {Object.entries(categories).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        )}
        <span className="muted">{entries.length} entries</span>
      </div>
      {notice && <div className="notice">{notice}</div>}
      {entries.length ? (
        <div className="data-table">
          <div className="table-head entry-grid">
            <span>Entry</span>
            <span>Category</span>
            <span>Value</span>
            <span>Actions</span>
          </div>
          {entries.map((entry) => (
            <div className="entry-grid table-row" key={entry.id}>
              <button className="entry-name" onClick={() => setEditing(entry)}>
                <span className="entry-icon">
                  <Fingerprint size={17} />
                </span>
                <span>
                  <strong>{entry.label}</strong>
                  <small>
                    {entry.isDefault ? 'Default · ' : ''}
                    {Object.keys(entry.values).filter((key) => !!entry.values[key]).length} fields
                  </small>
                </span>
              </button>
              <span className="muted">{categories[entry.category]}</span>
              <span className="mono preview-value">
                {entry.sensitivity === 'sensitive' && reveal !== entry.id ? (
                  <button className="text-button" onClick={() => setReveal(entry.id)}>
                    •••••• Reveal
                  </button>
                ) : (
                  Object.values(entry.values).filter(Boolean).join(' · ')
                )}
              </span>
              <div className="row">
                <button
                  className="icon-button"
                  title="Copy first saved value"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(Object.values(entry.values).find(Boolean) ?? '')
                      .then(() => setNotice('Copied to clipboard.'))
                      .catch(() => setNotice('Clipboard access failed.'))
                  }
                >
                  <Copy size={15} />
                </button>
                <button
                  className="icon-button"
                  title="Duplicate entry"
                  onClick={() =>
                    setEditing({
                      ...structuredClone(entry),
                      id: crypto.randomUUID(),
                      label: `${entry.label} copy`,
                      isDefault: false,
                    })
                  }
                >
                  <Plus size={15} />
                </button>
                <button
                  className="icon-button danger"
                  title="Delete entry"
                  onClick={() => {
                    if (confirm(`Delete ${entry.label}?`))
                      void vault.update((data) => {
                        data.entries = data.entries.filter((item) => item.id !== entry.id);
                        data.mappings = data.mappings.filter((item) => item.entryId !== entry.id);
                        data.profiles.forEach((profile) => {
                          profile.preferredEntryIds = profile.preferredEntryIds.filter(
                            (id) => id !== entry.id,
                          );
                        });
                      });
                  }}
                >
                  <Trash2 size={15} />
                </button>
                <button className="icon-button" title="Edit entry" onClick={() => setEditing(entry)}>
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Empty
          icon={<Fingerprint size={27} />}
          title={query ? 'No matching entries' : 'Your vault is empty'}
          detail={
            query
              ? 'Try another search or category.'
              : 'Add your personal details, contacts, education or reusable answers to start autofilling.'
          }
          action={
            <button
              className="button primary"
              onClick={() => setEditing(newEntry(answers ? 'answers' : 'personal'))}
            >
              <Plus size={16} /> Add entry
            </button>
          }
        />
      )}{' '}
      {editing && <EntryEditor entry={editing} vault={vault} close={() => setEditing(undefined)} />}{' '}
      {imported && (
        <Modal title="Review imported information" onClose={() => setImported(undefined)}>
          <form
            className="editor-form"
            onSubmit={(event) => {
              event.preventDefault();
              void vault
                .update((data) => {
                  mergeEntries(data, imported);
                })
                .then((ok) => {
                  if (ok) setImported(undefined);
                });
            }}
          >
            <p className="muted">
              Verify each extracted value. Remove anything you do not want to save. Details you already have
              are kept; new ones are added, and a different value is saved alongside the existing one.
            </p>
            {imported.map((entry) => (
              <div className="panel settings-card" key={entry.id}>
                <div className="row">
                  <input
                    aria-label="Entry label"
                    value={entry.label}
                    required
                    onChange={(event) =>
                      setImported((items) =>
                        items?.map((item) =>
                          item.id === entry.id ? { ...item, label: event.target.value } : item,
                        ),
                      )
                    }
                  />
                  <button
                    className="icon-button danger"
                    type="button"
                    title="Remove imported entry"
                    onClick={() => setImported((items) => items?.filter((item) => item.id !== entry.id))}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                {Object.entries(entry.values).map(([key, value]) => (
                  <label key={key}>
                    {catalog[entry.category].find((def) => def.key === key)?.label ?? key}
                    <input
                      value={value}
                      onChange={(event) =>
                        setImported((items) =>
                          items?.map((item) =>
                            item.id === entry.id
                              ? { ...item, values: { ...item.values, [key]: event.target.value } }
                              : item,
                          ),
                        )
                      }
                    />
                  </label>
                ))}
              </div>
            ))}
            <ErrorNotice message={vault.error} />
            <button className="button primary" disabled={!imported.length || vault.busy}>
              Merge {imported.length} reviewed entries
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}

function Documents({ vault }: { vault: VaultController }) {
  const [error, setError] = useState('');
  const [tagging, setTagging] = useState<{ id: string; tags: string }>();
  async function upload(file?: File) {
    if (!file) return;
    setError('');
    if (file.size > 8 * 1024 * 1024) {
      setError('Choose a document under 8 MB.');
      return;
    }
    const data = encodeBytes(new Uint8Array(await file.arrayBuffer()));
    await vault.update((state) => {
      state.documents.push({
        id: crypto.randomUUID(),
        name: file.name,
        mime: file.type || 'application/octet-stream',
        size: file.size,
        tags: suggestedTags(file.name),
        data,
        addedAt: Date.now(),
      });
    });
  }
  return (
    <>
      <SectionHeading
        title="Documents"
        detail="Keep resumes, transcripts and certificates encrypted on your device."
      >
        <label className="button primary file-button">
          <Upload size={16} /> Upload document
          <input
            type="file"
            onChange={(event) => {
              void upload(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </label>
      </SectionHeading>
      <ErrorNotice message={error} />
      {vault.data!.documents.length ? (
        <div className="data-table">
          {vault.data!.documents.map((doc) => (
            <div className="document-row" key={doc.id}>
              <span className="entry-icon">
                <FileText size={19} />
              </span>
              <div className="grow">
                <strong>{doc.name}</strong>
                <p className="muted small">
                  {Math.ceil(doc.size / 1024)} KB · {doc.tags.join(', ') || 'No tags'}
                </p>
              </div>
              <button
                className="button"
                onClick={() => setTagging({ id: doc.id, tags: doc.tags.join(', ') })}
              >
                Tags
              </button>
              <button
                className="button"
                onClick={() => download(doc.name, new Blob([decodeBytes(doc.data)], { type: doc.mime }))}
              >
                <ArrowDownToLine size={15} /> Download
              </button>
              <button
                className="icon-button danger"
                title="Delete document"
                onClick={() => {
                  if (confirm(`Delete ${doc.name}?`))
                    void vault.update((data) => {
                      data.documents = data.documents.filter((item) => item.id !== doc.id);
                      data.profiles.forEach((profile) => {
                        profile.documentIds = profile.documentIds.filter((id) => id !== doc.id);
                      });
                    });
                }}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <Empty
          icon={<FolderOpen size={28} />}
          title="No documents yet"
          detail="Upload a local document to organize it and retrieve it when an application requests a file."
        />
      )}
      <div className="notice">
        <ShieldCheck size={16} /> IntelliFill attaches these to upload fields when you autofill. Tag each file
        (resume, cover letter, transcript, photo) or keep the word in its file name; with several resumes, you
        pick one in the review panel and that site remembers it.
      </div>
      {tagging && (
        <Modal title="Document tags" onClose={() => setTagging(undefined)}>
          <form
            className="editor-form"
            onSubmit={(event) => {
              event.preventDefault();
              void vault
                .update((data) => {
                  const doc = data.documents.find((item) => item.id === tagging.id);
                  if (doc)
                    doc.tags = tagging.tags
                      .split(',')
                      .map((tag) => tag.trim())
                      .filter(Boolean);
                })
                .then((ok) => {
                  if (ok) setTagging(undefined);
                });
            }}
          >
            <label>
              Tags
              <input
                value={tagging.tags}
                onChange={(event) => setTagging({ ...tagging, tags: event.target.value })}
              />
            </label>
            <button className="button primary">Save tags</button>
          </form>
        </Modal>
      )}
    </>
  );
}
function Mappings({ vault }: { vault: VaultController }) {
  return (
    <>
      <SectionHeading
        title="Learned Mappings"
        detail="Website-specific field choices you explicitly remembered."
      />
      {vault.data!.mappings.length ? (
        <div className="data-table">
          {vault.data!.mappings.map((mapping) => (
            <div className="document-row" key={mapping.id}>
              <span className="entry-icon">
                <Link2 size={17} />
              </span>
              <div className="grow">
                <strong>{mapping.origin}</strong>
                <p className="muted mono small">{mapping.signature}</p>
                <span className="muted small">
                  {vault.data!.entries.find((entry) => entry.id === mapping.entryId)?.label ??
                    'Deleted entry'}{' '}
                  · {mapping.key}
                </span>
              </div>
              <button
                className="icon-button danger"
                title="Remove mapping"
                onClick={() =>
                  void vault.update((data) => {
                    data.mappings = data.mappings.filter((item) => item.id !== mapping.id);
                  })
                }
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <Empty
          icon={<Link2 size={28} />}
          title="No learned mappings"
          detail="Choose Remember this mapping when reviewing a field to record your correction."
        />
      )}
    </>
  );
}
function Applications({ vault }: { vault: VaultController }) {
  const [editing, setEditing] = useState<Application>();
  return (
    <>
      <SectionHeading title="Application History" detail="Track application records you create and confirm.">
        <button
          className="button primary"
          onClick={() =>
            setEditing({
              id: crypto.randomUUID(),
              organisation: '',
              website: '',
              type: '',
              submittedAt: '',
              profileId: vault.data!.activeProfileId,
              documentId: '',
              status: 'Draft',
              notes: '',
            })
          }
        >
          <Plus size={16} /> Add application
        </button>
      </SectionHeading>
      {vault.data!.applications.length ? (
        <div className="data-table">
          {vault.data!.applications.map((app) => (
            <div className="document-row" key={app.id}>
              <span className="entry-icon">
                <BriefcaseBusiness size={18} />
              </span>
              <div className="grow">
                <strong>{app.organisation}</strong>
                <p className="muted small">
                  {app.type} · {app.website}
                </p>
              </div>
              <span className="pill">{app.status}</span>
              <button className="button" onClick={() => setEditing({ ...app })}>
                Edit
              </button>
              <button
                className="icon-button danger"
                title="Delete application"
                onClick={() => {
                  if (confirm('Delete this application record?'))
                    void vault.update((data) => {
                      data.applications = data.applications.filter((item) => item.id !== app.id);
                    });
                }}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <Empty
          icon={<BriefcaseBusiness size={27} />}
          title="No tracked applications"
          detail="Create an application record when you want to track its status."
        />
      )}
      {editing && (
        <Modal title="Application record" onClose={() => setEditing(undefined)}>
          <form
            className="editor-form"
            onSubmit={(event) => {
              event.preventDefault();
              void vault
                .update((data) => {
                  const index = data.applications.findIndex((item) => item.id === editing.id);
                  if (index === -1) data.applications.push(editing);
                  else data.applications[index] = editing;
                })
                .then((ok) => {
                  if (ok) setEditing(undefined);
                });
            }}
          >
            <div className="form-grid">
              <label>
                Organisation
                <input
                  required
                  value={editing.organisation}
                  onChange={(event) => setEditing({ ...editing, organisation: event.target.value })}
                />
              </label>
              <label>
                Website
                <input
                  type="url"
                  value={editing.website}
                  onChange={(event) => setEditing({ ...editing, website: event.target.value })}
                />
              </label>
              <label>
                Application type
                <input
                  value={editing.type}
                  onChange={(event) => setEditing({ ...editing, type: event.target.value })}
                />
              </label>
              <label>
                Status
                <select
                  value={editing.status}
                  onChange={(event) =>
                    setEditing({ ...editing, status: event.target.value as ApplicationStatus })
                  }
                >
                  {statuses.map((status) => (
                    <option key={status}>{status}</option>
                  ))}
                </select>
              </label>
              <label>
                Confirmed submission date
                <input
                  type="date"
                  value={editing.submittedAt}
                  onChange={(event) => setEditing({ ...editing, submittedAt: event.target.value })}
                />
              </label>
              <label>
                Document
                <select
                  value={editing.documentId}
                  onChange={(event) => setEditing({ ...editing, documentId: event.target.value })}
                >
                  <option value="">None</option>
                  {vault.data!.documents.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              Notes
              <textarea
                value={editing.notes}
                onChange={(event) => setEditing({ ...editing, notes: event.target.value })}
              />
            </label>
            <button className="button primary">Save application</button>
          </form>
        </Modal>
      )}
    </>
  );
}
function Settings({ vault }: { vault: VaultController }) {
  const [settings, setSettings] = useState({ ...vault.data!.settings });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [restore, setRestore] = useState<string>();
  const [password, setPassword] = useState('');
  return (
    <>
      <SectionHeading title="Settings" detail="Control appearance, security and website access." />
      <div className="settings-stack">
        <form
          className="panel settings-card"
          onSubmit={(event) => {
            event.preventDefault();
            void vault
              .update((data) => {
                data.settings = settings;
              })
              .then((ok) => {
                if (ok) setMessage('Settings saved.');
              });
          }}
        >
          <h3>
            <SlidersHorizontal size={18} /> Preferences
          </h3>
          <div className="form-grid">
            <label>
              Appearance
              <select
                value={settings.theme}
                onChange={(event) =>
                  setSettings({ ...settings, theme: event.target.value as typeof settings.theme })
                }
              >
                <option value="dark">Dark</option>
                <option value="light">Light</option>
                <option value="system">System</option>
              </select>
            </label>
            <label>
              Ready threshold
              <input
                type="number"
                min={1}
                max={100}
                value={settings.highThreshold}
                onChange={(event) => setSettings({ ...settings, highThreshold: Number(event.target.value) })}
              />
            </label>
            <label>
              Recommendation threshold
              <input
                type="number"
                min={0}
                max={99}
                value={settings.mediumThreshold}
                onChange={(event) =>
                  setSettings({ ...settings, mediumThreshold: Number(event.target.value) })
                }
              />
            </label>
          </div>
          <button className="button primary" disabled={vault.busy}>
            Save preferences
          </button>
        </form>
        <section className="panel settings-card">
          <h3>
            <ShieldCheck size={18} /> Security and backups
          </h3>
          <p className="muted">
            Export a portable backup containing your personal information. Keep the file private.
          </p>
          <div className="row wrap">
            <button
              className="button"
              onClick={() =>
                void rpc('backup')
                  .then((value) =>
                    download('intellifill-backup.json', new Blob([value], { type: 'application/json' })),
                  )
                  .catch((error) => setError(error.message))
              }
            >
              <ArrowDownToLine size={16} /> Export backup
            </button>
            <label className="button file-button">
              <Upload size={16} /> Restore backup
              <input
                type="file"
                accept=".json,application/json"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file && confirm('Restore this backup? It will replace the current vault.'))
                    void file.text().then(setRestore);
                  event.target.value = '';
                }}
              />
            </label>
          </div>
        </section>
        <section className="panel settings-card">
          <h3>
            <KeyRound size={18} /> Website access
          </h3>
          <p className="muted">
            IntelliFill detects forms on websites where your browser allows extension access. Manage site
            access from your browser's extension settings.
          </p>
        </section>
        <section className="panel settings-card">
          <h3>
            <Command size={18} /> Keyboard shortcuts
          </h3>
          {[
            ['Scan current form', 'Alt + Shift + F'],
            ['Review autofill', 'Alt + Shift + A'],
            ['Open vault', 'Alt + Shift + V'],
            ['Command palette', 'Ctrl + K'],
          ].map(([name, keys]) => (
            <div className="row between" key={name}>
              <span>{name}</span>
              <kbd>{keys}</kbd>
            </div>
          ))}
          <p className="muted small">
            Use your browser's extension shortcuts page to change browser shortcuts and resolve conflicts.
          </p>
        </section>
      </div>
      <ErrorNotice message={error} />
      {message && <div className="notice">{message}</div>}
      {restore && (
        <Modal
          title="Restore backup"
          onClose={() => {
            setRestore(undefined);
            setPassword('');
          }}
        >
          <form
            className="editor-form"
            onSubmit={(event) => {
              event.preventDefault();
              void rpc('restore', restore, password)
                .then(async () => {
                  setRestore(undefined);
                  setPassword('');
                  await vault.refresh();
                  setMessage('Backup restored.');
                })
                .catch((error) => setError(error.message));
            }}
          >
            <label>
              Old backup password (only for legacy backups)
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <ErrorNotice message={error} />
            <button className="button primary">Restore backup</button>
          </form>
        </Modal>
      )}
    </>
  );
}
function Overview({ vault, navigate }: { vault: VaultController; navigate: (page: Page) => void }) {
  const data = vault.data!;
  const recent = [...data.entries]
    .filter((entry) => entry.lastUsedAt)
    .sort((a, b) => b.lastUsedAt! - a.lastUsedAt!)
    .slice(0, 5);
  return (
    <>
      <SectionHeading title="Overview" detail="Your information, ready for the next application.">
        <button className="button primary" onClick={() => navigate('Personal Vault')}>
          <Plus size={15} /> Add information
        </button>
      </SectionHeading>
      <div className="welcome-card">
        <div className="row">
          <span className="pill success">
            <ShieldCheck size={14} /> Vault unlocked
          </span>
          <span className="muted small">Encrypted on this device</span>
        </div>
        <h2>Your personal knowledge vault</h2>
        <p>Save your information once and IntelliFill will remember new answers on your next form.</p>
        <button className="button primary" onClick={() => navigate('Personal Vault')}>
          Manage vault <ArrowRight size={16} />
        </button>
      </div>
      <div className="overview-stats">
        {[
          { label: 'Vault entries', count: data.entries.length, icon: Fingerprint, page: 'Personal Vault' },
          { label: 'Documents', count: data.documents.length, icon: FolderOpen, page: 'Documents' },
          { label: 'Learned mappings', count: data.mappings.length, icon: Link2, page: 'Learned Mappings' },
        ].map((item) => (
          <button
            key={item.label}
            className="panel overview-stat"
            onClick={() => navigate(item.page as Page)}
          >
            <div className="row between">
              <item.icon size={19} />
              <ChevronRight size={16} />
            </div>
            <strong>{item.count}</strong>
            <span className="muted">{item.label}</span>
          </button>
        ))}
      </div>
      <div className="overview-columns">
        <section className="panel settings-card">
          <h3>Recently used entries</h3>
          {recent.length ? (
            recent.map((entry) => (
              <div className="row between" key={entry.id}>
                <strong>{entry.label}</strong>
                <span className="muted small">{new Date(entry.lastUsedAt!).toLocaleDateString()}</span>
              </div>
            ))
          ) : (
            <Empty
              icon={<History size={22} />}
              title="No recent activity"
              detail="Your recent entries appear here after a successful fill."
            />
          )}
        </section>
        <section className="panel settings-card">
          <h3>Automatic learning</h3>
          <p className="muted">New answers are saved as you complete forms you scan.</p>
          <div className="divider" />
          <h3>Getting started</h3>
          <div className="step">
            <span>
              <Check size={15} />
            </span>{' '}
            Create your encrypted vault
          </div>
          <div className="step">
            <span>{data.entries.length ? <Check size={15} /> : '2'}</span> Add personal information
          </div>
          <div className="step">
            <span>3</span> Open an application and scan
          </div>
          <button
            className="button"
            onClick={() => void browser.tabs.create({ url: browser.runtime.getURL('/demo.html') })}
          >
            Try the practice form <ArrowRight size={15} />
          </button>
        </section>
      </div>
    </>
  );
}
export function Dashboard() {
  const vault = useVault();
  const [page, setPage] = useState<Page>('Overview');
  const [advancedEntries, setAdvancedEntries] = useState(false);
  const [palette, setPalette] = useState(false);
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState('');
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPalette((previous) => !previous);
      }
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
  const entries = useMemo(
    () =>
      vault.data?.entries
        .filter((entry) => entry.label.toLowerCase().includes(query.toLowerCase()))
        .slice(0, 8) ?? [],
    [vault.data, query],
  );
  if (!vault.data) return <Unlock vault={vault} />;
  if (!vault.data.onboardingComplete && !vault.data.entries.length)
    return (
      <main className="onboarding-screen">
        <Brand />
        <QuickProfile vault={vault} onboarding onDone={() => setPage('Overview')} />
      </main>
    );
  const panels: Record<Page, ReactNode> = {
    Overview: <Overview vault={vault} navigate={setPage} />,
    'Personal Vault': advancedEntries ? (
      <>
        <button className="text-button" onClick={() => setAdvancedEntries(false)}>
          ← Back to your information
        </button>
        <VaultEntries vault={vault} />
      </>
    ) : (
      <QuickProfile
        key={vault.data.activeProfileId}
        vault={vault}
        onAdvanced={() => setAdvancedEntries(true)}
      />
    ),
    Documents: <Documents vault={vault} />,
    'Saved Answers': <VaultEntries vault={vault} answers />,
    'Learned Mappings': <Mappings vault={vault} />,
    'Application History': <Applications vault={vault} />,
    Settings: <Settings vault={vault} />,
  };
  return (
    <div className="dashboard">
      <aside className="dashboard-sidebar">
        <div className="sidebar-brand">
          <Brand />
          <span className="muted small">Personal workspace</span>
        </div>
        <button className="command-trigger" onClick={() => setPalette(true)}>
          <Search size={16} /> Search or command <kbd>Ctrl K</kbd>
        </button>
        <nav>
          {navigation.map((item) => (
            <button
              className={`nav-item ${page === item.name ? 'active' : ''}`}
              key={item.name}
              onClick={() => setPage(item.name)}
            >
              <item.icon size={17} />
              {item.name}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="row">
            <span className="status-dot" /> <span>Vault unlocked</span>
          </div>
        </div>
      </aside>
      <main className="dashboard-main">
        <header className="dashboard-topbar">
          <span className="muted">Workspace</span>
          <ChevronRight size={14} />
          <strong>{page}</strong>
          <div className="push row">
            <span className="pill success">
              <ShieldCheck size={13} /> Local only
            </span>
            <button className="icon-button" title="Settings" onClick={() => setPage('Settings')}>
              <CircleHelp size={18} />
            </button>
          </div>
        </header>
        <div className="dashboard-content">
          <ErrorNotice message={vault.error} />
          {toast && (
            <div className="notice">
              {toast}
              <button className="icon-button push" onClick={() => setToast('')}>
                <X size={14} />
              </button>
            </div>
          )}
          <div key={page}>{panels[page]}</div>
        </div>
      </main>
      {palette && (
        <Modal
          title="Command palette"
          onClose={() => {
            setPalette(false);
            setQuery('');
          }}
        >
          <div className="search-box">
            <Search size={18} />
            <input
              autoFocus
              placeholder="Search entries or commands…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="command-list">
            {navigation
              .filter((item) => item.name.toLowerCase().includes(query.toLowerCase()))
              .map((item) => (
                <button
                  className="menu-row"
                  key={item.name}
                  onClick={() => {
                    setPage(item.name);
                    setPalette(false);
                  }}
                >
                  <item.icon size={17} />
                  {item.name}
                  <ArrowRight className="push" size={15} />
                </button>
              ))}
            {entries.map((entry) => (
              <button
                className="menu-row"
                key={entry.id}
                onClick={() => {
                  if (entry.sensitivity === 'sensitive' && !confirm('Copy this sensitive value?')) return;
                  void navigator.clipboard
                    .writeText(Object.values(entry.values).find(Boolean) ?? '')
                    .then(() => {
                      setToast('Copied to clipboard.');
                      setPalette(false);
                    });
                }}
              >
                <Copy size={16} />
                {entry.label}
                <span className="muted push">Copy</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
