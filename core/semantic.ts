import { browser } from 'wxt/browser';
import { catalog } from './catalog';
import { cosineSimilarity, identifyField, manualCandidates, normalize } from './matching';
import type { Candidate, ReviewField, VaultData } from './types';
import type { RpcResult } from './rpc';

interface EmbeddingInput {
  text: string;
  canonical: boolean;
}
let running = false;
async function embed(inputs: EmbeddingInput[]): Promise<number[][]> {
  const url = browser.runtime.getURL('/semantic.html');
  const contexts = await browser.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [url],
  });
  if (!contexts.length)
    await browser.offscreen.createDocument({
      url: '/semantic.html',
      reasons: ['WORKERS'],
      justification: 'Run the packaged semantic embedding model in a dedicated local worker.',
    });
  const response = (await browser.runtime.sendMessage({ channel: 'intellifill-semantic', inputs })) as
    RpcResult<number[][]> | undefined;
  if (!response?.ok)
    throw new Error(response && !response.ok ? response.error : 'Semantic model unavailable');
  return response.value;
}
export async function closeSemantic(): Promise<void> {
  try {
    await browser.offscreen.closeDocument();
  } catch {
    /* no active document */
  }
}
/**
 * The phrasings a saved value answers to, each embedded on its own: a question is compared with
 * "town", "city of residence", … one at a time, because a run-on keyword list embeds as noise.
 */
function describe(candidate: Candidate, vault: VaultData): EmbeddingInput[] {
  const entry = vault.entries.find((item) => item.id === candidate.entryId)!;
  const definition = catalog[entry.category].find((item) => item.key === candidate.key);
  const custom = entry.category === 'custom' || candidate.key === 'answer';
  const phrases = custom
    ? // The answer itself says what it is about ("Built NyayaSetu, a legal-aid assistant…").
      [entry.label, entry.description, ...entry.aliases, candidate.value.slice(0, 200)]
    : [definition?.label, ...(definition?.aliases ?? [])];
  return [...new Set(phrases.map((phrase) => normalize(phrase ?? '').slice(0, 300)).filter(Boolean))]
    .slice(0, 12)
    .map((text) => ({ text, canonical: !custom }));
}
/** The question as asked: no page title or attribute names, which drown it out. */
function question(field: ReviewField['field']): string {
  return normalize(field.label || field.placeholder || field.name).slice(0, 300);
}
/** Similarity 0.45 (weak) to 0.8 (clear) as a score: 0.7 and above may fill on its own (85+). */
const scoreOf = (similarity: number) => Math.min(92, Math.round(40 + similarity * 65));
export async function addSemanticMatches(fields: ReviewField[], vault: VaultData): Promise<ReviewField[]> {
  if (running) throw new Error('Deeper matching is already running.');
  const work = fields
    .filter(
      (item) =>
        item.field.supported &&
        !item.field.populated &&
        !!question(item.field) &&
        (item.candidates[0]?.score ?? 0) < vault.settings.mediumThreshold,
    )
    .slice(0, 16)
    .map((item) => ({ item, candidates: manualCandidates(item.field, vault).slice(0, 32) }))
    .filter((item) => item.candidates.length);
  if (!work.length) return fields;
  const inputs: EmbeddingInput[] = [];
  const index = new Map<string, number>();
  function register(input: EmbeddingInput): number {
    const key = `${input.canonical}:${input.text}`;
    const saved = index.get(key);
    if (saved !== undefined) return saved;
    const next = inputs.length;
    inputs.push(input);
    index.set(key, next);
    return next;
  }
  const jobs = work.map(({ item, candidates }) => ({
    item,
    known: identifyField(item.field),
    multiline: item.field.type === 'textarea' || item.field.type === 'contenteditable',
    fieldIndex: register({ text: question(item.field), canonical: false }),
    candidates: candidates.map((candidate) => ({
      candidate,
      indexes: describe(candidate, vault).map(register),
    })),
  }));
  if (inputs.length > 1024) return fields;
  running = true;
  try {
    const vectors: number[][] = [];
    // The model page takes at most 128 texts per request; canonical phrases are cached after the first run.
    for (let start = 0; start < inputs.length; start += 128)
      vectors.push(...(await embed(inputs.slice(start, start + 128))));
    const updates = new Map<string, ReviewField>();
    for (const job of jobs) {
      const vector = vectors[job.fieldIndex];
      if (!vector?.length) continue;
      const semantic = job.candidates.flatMap(({ candidate, indexes }) => {
        // A field the catalog knows ("Middle name") is answered by its own key only.
        if (
          job.known &&
          job.known.key !== candidate.key &&
          !/^(?:answer|value)$|Email$|^email$/.test(candidate.key)
        )
          return [];
        // Paragraph answers do not go into one-line boxes like "Location".
        if (!job.multiline && candidate.value.length > 100) return [];
        const similarity = Math.max(
          ...indexes.map((index) => (vectors[index]?.length ? cosineSimilarity(vector, vectors[index]) : 0)),
        );
        // Open questions ("Tell us about something you built") are only ever suggested, so a looser
        // match to a saved answer is still worth showing.
        const open = job.multiline && /^(?:answer|value)$/.test(candidate.key);
        if (similarity < (open ? 0.4 : 0.45)) return [];
        return [{ ...candidate, score: scoreOf(similarity), explanation: 'Local semantic similarity' }];
      });
      const merged = new Map<string, Candidate>();
      for (const candidate of [...job.item.candidates, ...semantic]) {
        const key = `${candidate.entryId}:${candidate.key}`;
        if (candidate.score > (merged.get(key)?.score ?? -1)) merged.set(key, candidate);
      }
      updates.set(job.item.field.id, {
        ...job.item,
        candidates: [...merged.values()].sort((a, b) => b.score - a.score).slice(0, 8),
        status: 'attention',
      });
    }
    return fields.map((field) => updates.get(field.field.id) ?? field);
  } finally {
    running = false;
  }
}
