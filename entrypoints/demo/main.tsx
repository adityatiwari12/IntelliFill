import { createRoot } from 'react-dom/client';
import { useRef, useState } from 'react';
import { FormSession } from '../../core/dom';
import { reviewField } from '../../core/matching';
import type { ReviewField } from '../../core/types';
import { Brand, ErrorNotice, Unlock } from '../../ui/components';
import { useVault } from '../../ui/useVault';
import '../../ui/styles.css';

function Demo() {
  const vault = useVault();
  const form = useRef<FormSession>(new FormSession());
  const [fields, setFields] = useState<ReviewField[]>([]);
  const [approved, setApproved] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  if (!vault.data) return <Unlock vault={vault} />;
  function scan() {
    setMessage('');
    setError('');
    const result = form.current
      .scan()
      .fields.filter((field) => field.name.startsWith('practice_'))
      .map((field) => reviewField(field, vault.data!, location.origin));
    setFields(result);
    setApproved(new Set(result.filter((field) => field.status === 'ready').map((field) => field.field.id)));
  }
  async function fill() {
    try {
      const items = fields.flatMap((item) =>
        approved.has(item.field.id) &&
        item.candidates[0] &&
        !item.candidates[0].sensitive &&
        !item.field.populated
          ? [
              {
                fieldId: item.field.id,
                signature: item.field.signature,
                value: item.candidates[0].value,
                overwrite: false,
              },
            ]
          : [],
      );
      const results = await form.current.fill(items, form.current.documentToken);
      setMessage(`${results.filter((item) => item.ok).length} practice fields filled.`);
    } catch (error) {
      setError((error as Error).message);
    }
  }
  return (
    <main className="dashboard-content">
      <Brand />
      <header className="page-heading">
        <div>
          <h1>Practice autofill</h1>
          <p>Try reviewing and filling a local application form.</p>
        </div>
      </header>
      <div className="overview-columns">
        <form className="panel settings-card" onSubmit={(event) => event.preventDefault()}>
          <h3>Example application</h3>
          <label>
            First name
            <input name="practice_first_name" autoComplete="given-name" />
          </label>
          <label>
            Surname
            <input name="practice_surname" autoComplete="family-name" />
          </label>
          <label>
            Email address
            <input name="practice_email" type="email" autoComplete="email" />
          </label>
          <label>
            Institution attended
            <input name="practice_institution" />
          </label>
          <label>
            GitHub profile
            <input name="practice_github" type="url" />
          </label>
          <label>
            Professional summary
            <textarea name="practice_summary" />
          </label>
        </form>
        <section className="panel settings-card">
          <h3>Review suggestions</h3>
          <button className="button primary" onClick={scan}>
            Scan practice form
          </button>
          {fields.map((item) => (
            <label className="checkbox" key={item.field.id}>
              <input
                type="checkbox"
                disabled={item.status !== 'ready'}
                checked={approved.has(item.field.id)}
                onChange={(event) =>
                  setApproved((previous) => {
                    const next = new Set(previous);
                    if (event.target.checked) next.add(item.field.id);
                    else next.delete(item.field.id);
                    return next;
                  })
                }
              />
              {item.field.label} ·{' '}
              {item.status === 'ready' ? item.candidates[0]?.value : 'Needs manual review'}
            </label>
          ))}
          <button className="button primary" disabled={!approved.size} onClick={() => void fill()}>
            Fill selected practice fields
          </button>
          <button
            className="button"
            onClick={() => {
              const results = form.current.undo();
              setMessage(`${results.filter((item) => item.ok).length} practice fields restored.`);
            }}
          >
            Undo
          </button>
          {message && <div className="notice">{message}</div>}
          <ErrorNotice message={error} />
        </section>
      </div>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Demo />);
