import { useState } from 'react';
import { BookOpen, Check, LoaderCircle, X } from 'lucide-react';
import { rpc } from '../core/rpc';
import type { CapturedAnswer, ScanResult } from '../core/types';
import { ErrorNotice } from './components';
import './learn-from-form.css';

export function LearnFromForm({
  scan,
  onSaved,
  disabled,
}: {
  scan: ScanResult;
  onSaved: () => Promise<void>;
  disabled: boolean;
}) {
  const [answers, setAnswers] = useState<CapturedAnswer[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function preview() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const current = await rpc('capture', scan.id);
      setAnswers(current);
      setSelected(new Set(current.map((item) => item.fieldId)));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      const approved = answers?.filter((answer) => selected.has(answer.fieldId)) ?? [];
      const count = await rpc('learn', scan.id, approved);
      setAnswers(null);
      setSelected(new Set());
      setNotice(`${count} of ${approved.length} answers saved for future applications.`);
      if (count) await onSaved();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function toggle(fieldId: string, checked: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) next.add(fieldId);
      else next.delete(fieldId);
      return next;
    });
  }

  return (
    <section className="learn-form panel">
      <div className="row between">
        <h3>
          <BookOpen size={16} /> Learn from form
        </h3>
        {answers && (
          <button
            className="icon-button"
            title="Close preview"
            onClick={() => setAnswers(null)}
            disabled={busy}
          >
            <X size={16} />
          </button>
        )}
      </div>
      {!answers ? (
        <>
          <p className="muted small">
            New answers are saved automatically as you complete fields. Preview existing answers to save
            information entered before scanning.
          </p>
          <button className="button wide" disabled={busy || disabled} onClick={() => void preview()}>
            {busy ? <LoaderCircle className="spin" size={16} /> : <BookOpen size={16} />} Preview filled
            answers
          </button>
        </>
      ) : (
        <>
          <p className="muted small">Choose which of the current answers to save in your encrypted vault.</p>
          {answers.length ? (
            <>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={selected.size === answers.length}
                  onChange={(event) =>
                    setSelected(
                      event.target.checked ? new Set(answers.map((item) => item.fieldId)) : new Set(),
                    )
                  }
                />{' '}
                Select all ({answers.length})
              </label>
              <div className="learn-answer-list">
                {answers.map((answer) => (
                  <label className="learn-answer checkbox" key={answer.fieldId}>
                    <input
                      type="checkbox"
                      checked={selected.has(answer.fieldId)}
                      onChange={(event) => toggle(answer.fieldId, event.target.checked)}
                    />
                    <span>
                      <strong>{answer.label}</strong>
                      <span className="muted">{answer.value}</span>
                    </span>
                  </label>
                ))}
              </div>
              <button
                className="button primary wide"
                disabled={busy || disabled || !selected.size}
                onClick={() => void save()}
              >
                {busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />} Save{' '}
                {selected.size} answers
              </button>
            </>
          ) : (
            <p className="muted small">
              No filled answers found. Enter information on the form, then preview again.
            </p>
          )}
          <button className="text-button" disabled={busy || disabled} onClick={() => void preview()}>
            Refresh preview
          </button>
        </>
      )}
      <ErrorNotice message={error} />
      {notice && (
        <div className="notice success-text" role="status">
          {notice}
        </div>
      )}
    </section>
  );
}
