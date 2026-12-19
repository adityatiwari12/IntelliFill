import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleCheck,
  ClipboardList,
  Crosshair,
  LoaderCircle,
  RotateCcw,
  ScanLine,
  Search,
} from 'lucide-react';
import { rpc } from '../core/rpc';
import type { Candidate, FillResult, ReviewField, ScanResult, Selection } from '../core/types';
import { Empty, ErrorNotice } from './components';
import { LearnFromForm } from './LearnFromForm';

const candidateId = (item: Candidate) => `${item.entryId}:${item.key}`;
function choiceFor(field: ReviewField): Selection | undefined {
  const top = field.candidates[0];
  return field.status === 'ready' && top
    ? {
        fieldId: field.field.id,
        entryId: top.entryId,
        key: top.key,
        overwrite: false,
        sensitiveConfirmed: false,
        remember: false,
      }
    : undefined;
}
/** A clear semantic match (high similarity, well ahead of the next value) is pre-selected like a rule match. */
function semanticChoice(field: ReviewField): Selection | undefined {
  const top = field.candidates[0];
  if (
    !top ||
    top.explanation !== 'Local semantic similarity' ||
    top.sensitive ||
    field.field.type === 'checkbox'
  )
    return undefined;
  const rival = field.candidates.find((candidate) => candidate.value !== top.value);
  if (top.score < 85 || (rival && top.score - rival.score < 6)) return undefined;
  return choiceFor({ ...field, status: 'ready' });
}
export function Review({ scan, onRefresh }: { scan: ScanResult; onRefresh: () => Promise<void> }) {
  const [selected, setSelected] = useState<Record<string, Selection>>({});
  const [manual, setManual] = useState<Record<string, Candidate[]>>({});
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<FillResult[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [semanticBusy, setSemanticBusy] = useState(false);
  const [enrichment, setEnrichment] = useState<{ scanId: string; fields?: ReviewField[]; error?: string }>();
  const semanticResult = enrichment?.scanId === scan.id ? enrichment : undefined;
  const fields = semanticResult?.fields ?? scan.fields;
  useEffect(() => {
    setSelected(
      Object.fromEntries(
        scan.fields.flatMap((field) => {
          const choice = choiceFor(field);
          return choice ? [[field.field.id, choice]] : [];
        }),
      ),
    );
    setManual({});
    setResult([]);
    setError('');
    // Fields the rules could not place go to the local model straight away.
    if (scan.fields.some((item) => item.field.supported && item.status === 'attention'))
      void findMoreMatches();
  }, [scan.id]);
  const groups = useMemo(() => {
    const grouped: Record<string, ReviewField[]> = {};
    for (const item of fields) {
      if (
        !`${item.field.label} ${item.field.name} ${item.candidates.map((candidate) => candidate.label).join(' ')}`
          .toLowerCase()
          .includes(query.toLowerCase())
      )
        continue;
      const group = item.status;
      (grouped[group] ??= []).push(item);
    }
    return grouped;
  }, [fields, query]);
  const choices = Object.values(selected);
  async function findMoreMatches() {
    const scanId = scan.id;
    setSemanticBusy(true);
    try {
      const results = await rpc('semantic', scanId);
      const ids = new Set(scan.fields.map((item) => item.field.id));
      const enriched = results.filter((item) => ids.has(item.field.id));
      setEnrichment({ scanId, fields: enriched });
      setSelected((previous) => {
        const next = { ...previous };
        for (const item of enriched) {
          const choice = !next[item.field.id] && semanticChoice(item);
          if (choice) next[item.field.id] = choice;
        }
        return next;
      });
    } catch (error) {
      setEnrichment({
        scanId,
        error: `${(error as Error).message} You can still use the current suggestions.`,
      });
    } finally {
      setSemanticBusy(false);
    }
  }
  function select(item: ReviewField, id: string) {
    const fieldId = item.field.id;
    const candidate = [...item.candidates, ...(manual[fieldId] ?? [])].find(
      (value) => candidateId(value) === id,
    );
    setSelected((previous) => {
      const next = { ...previous };
      if (candidate)
        next[fieldId] = {
          fieldId,
          entryId: candidate.entryId,
          key: candidate.key,
          overwrite: false,
          sensitiveConfirmed: false,
          remember: true,
        };
      else delete next[fieldId];
      return next;
    });
  }
  function changeSelection(fieldId: string, change: Partial<Selection>) {
    setSelected((previous) => ({ ...previous, [fieldId]: { ...previous[fieldId]!, ...change } }));
  }
  async function mapField(fieldId: string) {
    try {
      setManual((previous) => ({ ...previous, [fieldId]: previous[fieldId] ?? [] }));
      const choices = await rpc('manual', scan.id, fieldId);
      setManual((previous) => ({ ...previous, [fieldId]: choices }));
    } catch (error) {
      setError((error as Error).message);
    }
  }
  async function fill(items: Selection[]) {
    setBusy(true);
    setError('');
    try {
      const outcomes = await rpc('fill', scan.id, items);
      setResult(outcomes);
      setSelected({});
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function undo() {
    setBusy(true);
    setError('');
    try {
      const outcomes = await rpc('undo', scan.tabId);
      setResult(outcomes);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const ready = scan.fields.filter((item) => item.status === 'ready').length;
  if (!scan.fields.length)
    return (
      <Empty
        icon={<ClipboardList size={25} />}
        title="No form fields found"
        detail="Open an application, then scan the visible form."
        action={
          <button className="button" onClick={() => void onRefresh()}>
            <ScanLine size={16} /> Scan again
          </button>
        }
      />
    );
  return (
    <div className="review-stack">
      <div className="progress-header">
        <div>
          <span className="muted">Ready for review</span>
          <strong>
            {ready} <small>/ {scan.fields.length}</small>
          </strong>
        </div>
        <span className="pill success">
          <CircleCheck size={13} />
          {Math.round((ready / scan.fields.length) * 100)}%
        </span>
      </div>
      <div className="progress-track">
        <span style={{ width: `${(ready / scan.fields.length) * 100}%` }} />
      </div>
      <LearnFromForm scan={scan} onSaved={onRefresh} disabled={busy} />
      {scan.fields.some((item) => item.status === 'attention') && !result.length && (
        <>
          <button
            className="button wide"
            disabled={busy || semanticBusy}
            onClick={() => void findMoreMatches()}
          >
            {semanticBusy ? <LoaderCircle className="spin" size={16} /> : <Search size={16} />}
            {semanticBusy ? 'Finding additional matches…' : 'Find more matches'}
          </button>
          {semanticResult?.error && <ErrorNotice message={semanticResult.error} />}
          {semanticResult?.fields && (
            <span className="muted small" role="status">
              Additional matching complete. Review the suggested values below.
            </span>
          )}
        </>
      )}
      <div className="search-box">
        <Search size={16} />
        <input
          aria-label="Search fields"
          placeholder="Search detected fields"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <ErrorNotice message={error} />
      {!!result.length && (
        <div className="notice">
          <CircleCheck size={16} /> {result.filter((item) => item.ok).length} of {result.length} operations
          succeeded. {result.some((item) => !item.ok) && 'Check the failed fields and try manual entry.'}
          <button className="text-button" onClick={() => void onRefresh()}>
            Rescan
          </button>
        </div>
      )}
      {(['ready', 'attention', 'populated', 'unsupported'] as const)
        .filter((group) => groups[group]?.length)
        .map((group) => (
          <details className="review-group" key={group} open={group === 'ready' || group === 'attention'}>
            <summary>
              {
                {
                  ready: 'Ready to fill',
                  attention: 'Needs your input',
                  populated: 'Already filled',
                  unsupported: 'Unsupported',
                }[group]
              }
              <span>
                {groups[group]!.length}
                <ChevronDown size={14} />
              </span>
            </summary>
            {groups[group]!.map((item) => {
              const id = item.field.id;
              const choice = selected[id];
              const alternatives = Array.from(
                new Map(
                  [...item.candidates, ...(manual[id] ?? [])].map((candidate) => [
                    candidateId(candidate),
                    candidate,
                  ]),
                ).values(),
              );
              const candidate = alternatives.find(
                (item) => choice && item.entryId === choice.entryId && item.key === choice.key,
              );
              const outcome = result.find((value) => value.fieldId === id);
              return (
                <div className="review-item" key={id}>
                  <div className="row between">
                    <div className="field-title">
                      <strong>{item.field.label || item.field.name || 'Unnamed field'}</strong>
                      <span className="muted">
                        {item.field.type}
                        {item.field.required ? ' · required' : ''}
                      </span>
                    </div>
                    <button
                      className="icon-button"
                      title="Locate field"
                      aria-label="Locate field"
                      onClick={() => void rpc('focus', scan.id, id).catch((error) => setError(error.message))}
                    >
                      <Crosshair size={15} />
                    </button>
                  </div>
                  <div className="row wrap">
                    <span
                      className={`pill ${item.status === 'ready' ? 'success' : item.status === 'attention' ? 'warning' : ''}`}
                    >
                      {item.status === 'ready' ? (
                        <Check size={12} />
                      ) : item.status === 'attention' ? (
                        <AlertTriangle size={12} />
                      ) : null}
                      {item.status === 'ready'
                        ? 'Ready'
                        : item.status === 'attention'
                          ? 'Needs review'
                          : item.status === 'populated'
                            ? 'Already populated'
                            : 'Unsupported'}
                    </span>
                    {candidate && candidate.score > 0 && (
                      <span className="mono muted">{candidate.score}/100</span>
                    )}
                  </div>
                  {item.field.supported ? (
                    <>
                      <select
                        aria-label={`Value for ${item.field.label}`}
                        value={candidate ? candidateId(candidate) : ''}
                        onChange={(event) => select(item, event.target.value)}
                      >
                        <option value="">Skip / choose a value</option>
                        {alternatives.map((value) => (
                          <option key={candidateId(value)} value={candidateId(value)}>
                            {value.label} · {value.sensitive ? '••••••' : value.value.slice(0, 40)}
                          </option>
                        ))}
                      </select>
                      {candidate && (
                        <>
                          <div className="match-explanation">{candidate.explanation}</div>
                          {candidate.sensitive && (
                            <label className="checkbox">
                              <input
                                type="checkbox"
                                checked={choice?.sensitiveConfirmed ?? false}
                                onChange={(event) =>
                                  changeSelection(id, { sensitiveConfirmed: event.target.checked })
                                }
                              />{' '}
                              Confirm sensitive value
                            </label>
                          )}
                          {item.field.populated && (
                            <label className="checkbox">
                              <input
                                type="checkbox"
                                checked={choice?.overwrite ?? false}
                                onChange={(event) => changeSelection(id, { overwrite: event.target.checked })}
                              />{' '}
                              Replace existing value
                            </label>
                          )}
                          <label className="checkbox">
                            <input
                              type="checkbox"
                              checked={choice?.remember ?? false}
                              onChange={(event) => changeSelection(id, { remember: event.target.checked })}
                            />{' '}
                            Remember this mapping
                          </label>
                        </>
                      )}
                      <div className="row between">
                        <button className="text-button" onClick={() => void mapField(id)}>
                          Search saved fields
                        </button>
                        <button
                          className="text-button"
                          disabled={!choice || busy || !!result.length}
                          onClick={() => choice && void fill([choice])}
                        >
                          Fill field <ArrowUpRight size={13} />
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="muted">{item.field.reason}</p>
                  )}
                  {outcome && (
                    <div className={outcome.ok ? 'success-text' : 'error-text'}>
                      {outcome.ok ? 'Completed' : outcome.reason}
                    </div>
                  )}
                </div>
              );
            })}
          </details>
        ))}
      <div className="review-footer">
        <p className="small muted">
          The website can read information inserted into its form. Review your choices before filling.
        </p>
        <button
          className="button primary wide"
          disabled={!choices.length || busy || !!result.length}
          onClick={() => void fill(choices)}
        >
          {busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />} Fill {choices.length}{' '}
          selected {choices.length === 1 ? 'field' : 'fields'}
        </button>
        <button className="button wide" disabled={busy} onClick={() => void undo()}>
          <RotateCcw size={15} /> Undo last fill
        </button>
      </div>
    </div>
  );
}
