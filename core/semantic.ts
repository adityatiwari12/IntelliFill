import { browser } from 'wxt/browser';
import { catalog } from './catalog';
import { cosineSimilarity, manualCandidates, normalize } from './matching';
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
function describe(candidate: Candidate, vault: VaultData): EmbeddingInput {
  const entry = vault.entries.find((item) => item.id === candidate.entryId)!;
  const definition = catalog[entry.category].find((item) => item.key === candidate.key);
  const custom = entry.category === 'custom' || candidate.key === 'answer';
  return {
    text: custom
      ? [entry.label, entry.description, ...entry.aliases].join(' ').slice(0, 500)
      : [definition?.label, ...(definition?.aliases ?? [])].join(' '),
    canonical: !custom,
  };
}
export async function addSemanticMatches(fields: ReviewField[], vault: VaultData): Promise<ReviewField[]> {
  if (running) throw new Error('Deeper matching is already running.');
  const work = fields
    .filter(
      (item) =>
        item.field.supported &&
        !item.field.populated &&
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
    fieldIndex: register({
      text: normalize(`${item.field.label} ${item.field.placeholder} ${item.field.name}`).slice(0, 300),
      canonical: false,
    }),
    candidates: candidates.map((candidate) => ({ candidate, index: register(describe(candidate, vault)) })),
  }));
  if (inputs.length > 128) return fields;
  running = true;
  try {
    const vectors = await embed(inputs);
    const updates = new Map<string, ReviewField>();
    for (const job of jobs) {
      const vector = vectors[job.fieldIndex];
      if (!vector) continue;
      const semantic = job.candidates.flatMap(({ candidate, index }) => {
        const target = vectors[index];
        if (!target) return [];
        const similarity = cosineSimilarity(vector, target);
        if (similarity < 0.5) return [];
        return [
          {
            ...candidate,
            score: Math.min(92, Math.round(45 + similarity * 50)),
            explanation: 'Local semantic similarity',
          },
        ];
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
