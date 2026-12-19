import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Check, ChevronDown, ShieldCheck } from 'lucide-react';
import { catalog } from '../core/catalog';
import { profileSections, profileValues, saveProfileValues, type ProfileValues } from '../core/profile';
import type { Category } from '../core/types';
import type { VaultController } from './useVault';
import { ErrorNotice } from './components';
import './quick-profile.css';

const primaryFields = new Set([
  'firstName',
  'lastName',
  'email',
  'collegeEmail',
  'phone',
  'institution',
  'degree',
  'specialisation',
  'graduationDate',
  'githubUrl',
  'linkedinUrl',
  'portfolioUrl',
  'currentCompensation',
  'expectedCompensation',
  'noticePeriod',
  'availability',
]);

function inputType(key: string): string {
  if (key === 'email' || key.endsWith('Email')) return 'email';
  if (key === 'phone') return 'tel';
  if (key.endsWith('Url')) return 'url';
  if (key === 'birthDate') return 'date';
  return 'text';
}

export function QuickProfile({
  vault,
  onboarding = false,
  onDone,
  onAdvanced,
}: {
  vault: VaultController;
  onboarding?: boolean;
  onDone?: () => void;
  onAdvanced?: () => void;
}) {
  const [original, setOriginal] = useState(() => profileValues(vault.data!));
  const [values, setValues] = useState<ProfileValues>(() => structuredClone(original));
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const current = profileValues(vault.data!);
    setValues((previous) => {
      const merged = structuredClone(current);
      for (const section of profileSections) {
        for (const key of section.fields) {
          if (previous[section.category]?.[key] !== original[section.category]?.[key]) {
            merged[section.category]![key] = previous[section.category]?.[key] ?? '';
          }
        }
      }
      return merged;
    });
    setOriginal(current);
  }, [vault.snapshot?.revision]);

  function change(category: Category, key: string, value: string) {
    setSaved(false);
    setValues((previous) => ({ ...previous, [category]: { ...previous[category], [key]: value } }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (await vault.update((data) => saveProfileValues(data, values, original))) {
      setOriginal(structuredClone(values));
      setSaved(true);
      onDone?.();
    }
  }

  function renderFields(extra: boolean) {
    return profileSections.map((section) => {
      const fields = section.fields.filter((key) => primaryFields.has(key) !== extra);
      if (!fields.length) return null;
      return (
        <section className="quick-profile-section" key={section.category}>
          <h2>{section.title}</h2>
          <div className="form-grid">
            {fields.map((key) => {
              const definition = catalog[section.category].find((item) => item.key === key)!;
              const long = key === 'summary' || key === 'careerObjectives' || key === 'skills';
              const value = values[section.category]?.[key] ?? '';
              return (
                <label key={key} className={long || key === 'address1' || key === 'address2' ? 'full' : ''}>
                  {definition.label}
                  {long ? (
                    <textarea
                      rows={3}
                      value={value}
                      onChange={(event) => change(section.category, key, event.target.value)}
                    />
                  ) : (
                    <input
                      type={inputType(key)}
                      value={value}
                      onChange={(event) => change(section.category, key, event.target.value)}
                      placeholder={
                        key === 'graduationDate'
                          ? 'e.g. 2028 or 2028-05-01'
                          : key.endsWith('Url')
                            ? 'https://…'
                            : undefined
                      }
                    />
                  )}
                </label>
              );
            })}
          </div>
        </section>
      );
    });
  }

  return (
    <div className="quick-profile">
      <header className="page-heading">
        <div>
          <h1>{onboarding ? 'Set up your information' : 'Your information'}</h1>
          <p>
            {onboarding
              ? 'Add whatever you know now. IntelliFill can learn the rest as you apply.'
              : 'Edit your everyday information in one place.'}
          </p>
        </div>
        {onAdvanced && (
          <button className="button" onClick={onAdvanced}>
            Advanced entries
          </button>
        )}
      </header>
      <form className="quick-profile-form" onSubmit={(event) => void save(event)}>
        <div className="quick-profile-grid">{renderFields(false)}</div>
        <details className="quick-profile-more" open={!onboarding || undefined}>
          <summary>
            More details <span className="muted">Optional</span>
            <ChevronDown size={16} />
          </summary>
          <div className="quick-profile-grid">{renderFields(true)}</div>
        </details>
        <ErrorNotice message={vault.error} />
        {saved && (
          <div className="notice success-text" role="status">
            <Check size={16} /> Profile saved.
          </div>
        )}
        <div className="quick-profile-actions">
          <span className="muted small">
            <ShieldCheck size={16} /> All information stays encrypted on this device.
          </span>
          {onboarding && (
            <button
              type="button"
              className="button"
              disabled={vault.busy}
              onClick={() =>
                void vault
                  .update((data) => {
                    data.onboardingComplete = true;
                  })
                  .then((ok) => {
                    if (ok) onDone?.();
                  })
              }
            >
              Skip for now
            </button>
          )}
          <button className="button primary" disabled={vault.busy}>
            {vault.busy ? 'Saving…' : onboarding ? 'Save and continue' : 'Save information'}
            <ArrowRight size={16} />
          </button>
        </div>
      </form>
    </div>
  );
}
