import { browser } from 'wxt/browser';
import {
  createVault,
  expireVault,
  exportBackup,
  lockVault,
  readVault,
  restoreBackup,
  saveVault,
  unlockVault,
  vaultStatus,
  type VaultSnapshot,
} from '../core/vault';
import type { VaultDocument } from '../core/types';
import { manualCandidates, reviewField } from '../core/matching';
import type {
  AutofillReport,
  Candidate,
  CapturedAnswer,
  FieldDescriptor,
  FillResult,
  ReportRow,
  ReviewField,
  ScanResult,
  Selection,
} from '../core/types';
import type { RpcResult } from '../core/rpc';
import { addSemanticMatches, closeSemantic } from '../core/semantic';
import { learnAnswer, rememberMapping } from '../core/learning';
import { accepts, documentChoices } from '../core/documents';

/** One frame of the page that holds part of the form (0 is the top page). */
interface PlanFrame {
  origin: string;
  documentToken: string;
}
interface Plan {
  id: string;
  tabId: number;
  origin: string;
  profileId: string;
  revision: number;
  frames: Record<number, PlanFrame>;
  fields: FieldDescriptor[];
  scannedAt: number;
}
const frameOf = (field: FieldDescriptor) => field.frameId ?? 0;
/** Origin the field lives on: an embedded application form keeps its own site's learned mappings. */
const originOf = (plan: Plan, field: FieldDescriptor) => plan.frames[frameOf(field)]?.origin ?? plan.origin;
const PLAN_PREFIX = 'intellifill-plan:';
async function scanDeadline<T>(operation: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), 10_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
const trustedPaths = new Set([
  '/popup.html',
  '/dashboard.html',
  '/sidepanel.html',
  '/review.html',
  '/demo.html',
]);
function trustedSender(sender: { id?: string; url?: string }): boolean {
  if (sender.id !== browser.runtime.id || !sender.url) return false;
  try {
    const url = new URL(sender.url);
    return (
      url.protocol === 'chrome-extension:' &&
      url.hostname === browser.runtime.id &&
      trustedPaths.has(url.pathname)
    );
  } catch {
    return false;
  }
}
async function sendAgent<T>(
  tabId: number,
  action: string,
  extra: Record<string, unknown> = {},
  frameId = 0,
): Promise<T> {
  const response = (await browser.tabs.sendMessage(
    tabId,
    { channel: 'intellifill-agent', action, ...extra },
    { frameId },
  )) as RpcResult<T> | undefined;
  if (!response) throw new Error('The form is unavailable. Scan the page again.');
  if (!response.ok) throw new Error(response.error);
  return response.value;
}
async function getTab(id?: number) {
  const tab =
    id === undefined
      ? (await browser.tabs.query({ active: true, currentWindow: true }))[0]
      : await browser.tabs.get(id);
  if (tab?.id === undefined || !tab.url || !/^https?:\/\//.test(tab.url))
    throw new Error('Open an authorised website and invoke IntelliFill from the toolbar.');
  return { ...tab, id: tab.id, origin: new URL(tab.url).origin };
}
async function getPlan(id: string): Promise<Plan> {
  if (typeof id !== 'string') throw new Error('Invalid review request.');
  const plans = await browser.storage.session.get(null);
  const plan = Object.entries(plans)
    .filter(([key]) => key.startsWith(PLAN_PREFIX))
    .map(([, value]) => value as Plan)
    .find((value) => value.id === id);
  if (!plan || Date.now() - plan.scannedAt > 10 * 60_000) throw new Error('This review expired. Scan again.');
  const tab = await getTab(plan.tabId);
  if (tab.origin !== plan.origin) throw new Error('The website changed. Scan again.');
  return plan;
}
async function clearPlans() {
  const plans = await browser.storage.session.get(null);
  const keys = Object.keys(plans).filter((key) => key.startsWith(PLAN_PREFIX));
  await Promise.allSettled(
    keys.flatMap((key) => {
      const plan = plans[key] as Plan;
      return Object.keys(plan.frames ?? { 0: true }).map((frame) =>
        sendAgent(plan.tabId, 'dispose', {}, Number(frame)),
      );
    }),
  );
  if (keys.length) await browser.storage.session.remove(keys);
}
async function scan(tabId?: number): Promise<ScanResult> {
  const vault = await readVault();
  const tab = await getTab(tabId);
  let frameIds: number[];
  try {
    // Application forms are often embedded from another site (job boards, portals), so every frame is scanned.
    const injected = await scanDeadline(
      browser.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: ['/form-agent.js'],
      }),
      'Website is taking too long to respond.',
    );
    frameIds = [...new Set([0, ...injected.map((item) => item.frameId)])];
  } catch {
    throw new Error(
      'Website access is unavailable. Click the extension toolbar icon on that website, or grant site access.',
    );
  }
  // Saved records per repeatable section, so the page can open one card for each.
  const records = Object.fromEntries(
    (['experience', 'education'] as const).map((category) => [
      category,
      vault.data.entries.filter((entry) => entry.category === category).length,
    ]),
  );
  const scans = await Promise.all(
    frameIds.map((frameId) =>
      scanDeadline(
        sendAgent<{ fields: FieldDescriptor[]; documentToken: string; origin: string }>(
          tab.id,
          'scan',
          { records },
          frameId,
        ),
        'scan timeout',
      ).then(
        (value) => ({ frameId, value }),
        (error: unknown) => ({ frameId, error }),
      ),
    ),
  );
  const top = scans.find((item) => item.frameId === 0);
  if (!top || 'error' in top)
    throw new Error('The form took too long to scan. Wait for the website to finish loading and scan again.');
  const frames: Record<number, PlanFrame> = {};
  const fields: FieldDescriptor[] = [];
  for (const item of scans) {
    if ('error' in item) continue;
    const { fields: found, documentToken, origin } = item.value;
    if (!Array.isArray(found) || typeof documentToken !== 'string') throw new Error('Invalid form response.');
    if (item.frameId !== 0 && !found.length) continue;
    frames[item.frameId] = {
      documentToken,
      origin:
        item.frameId === 0 || typeof origin !== 'string' || !/^https?:\/\//.test(origin)
          ? tab.origin
          : origin,
    };
    fields.push(...found.map((field) => ({ ...field, frameId: item.frameId })));
  }
  if (fields.length > 500) throw new Error('Invalid form response.');
  const plan: Plan = {
    id: crypto.randomUUID(),
    tabId: tab.id,
    origin: tab.origin,
    profileId: vault.data.activeProfileId,
    revision: vault.revision,
    frames,
    fields,
    scannedAt: Date.now(),
  };
  await browser.storage.session.set({ [PLAN_PREFIX + tab.id]: plan });
  const reviewed = fields.map((field) => reviewField(field, vault.data, originOf(plan, field)));
  return {
    id: plan.id,
    tabId: tab.id,
    origin: tab.origin,
    title: tab.title ?? tab.origin,
    profileId: plan.profileId,
    fields: reviewed,
    scannedAt: plan.scannedAt,
  };
}
async function semanticMatches(planId: string) {
  const plan = await getPlan(planId);
  const snapshot = await readVault(false);
  if (snapshot.revision !== plan.revision || snapshot.data.activeProfileId !== plan.profileId)
    throw new Error('Vault or profile changed. Scan again.');
  const reviewed = plan.fields.map((field) => reviewField(field, snapshot.data, originOf(plan, field)));
  const enhanced = await addSemanticMatches(reviewed, snapshot.data);
  const status = await vaultStatus();
  if (!status.unlocked || status.revision !== snapshot.revision)
    throw new Error('Vault changed. Scan again.');
  await getPlan(planId);
  return enhanced;
}
async function fill(planId: string, selections: Selection[]): Promise<FillResult[]> {
  const plan = await getPlan(planId);
  const snapshot = await readVault();
  if (snapshot.revision !== plan.revision || snapshot.data.activeProfileId !== plan.profileId)
    throw new Error('Vault or profile changed. Scan again.');
  if (!Array.isArray(selections) || !selections.length || selections.length > plan.fields.length)
    throw new Error('Select fields before filling.');
  const seen = new Set<string>();
  const approvals = selections.map((selection) => {
    const field = plan.fields.find((item) => item.id === selection.fieldId);
    if (!field || !field.supported || seen.has(field.id))
      throw new Error('Invalid field selection. Scan again.');
    seen.add(field.id);
    const candidate = [
      ...reviewField(field, snapshot.data, originOf(plan, field)).candidates,
      ...manualCandidates(field, snapshot.data),
    ].find((item) => item.entryId === selection.entryId && item.key === selection.key);
    if (!candidate || !candidate.compatible) throw new Error('Selected value is no longer compatible.');
    if (candidate.sensitive && selection.sensitiveConfirmed !== true)
      throw new Error('Confirm the sensitive field explicitly.');
    if (candidate.sensitive && !originOf(plan, field).startsWith('https://'))
      throw new Error(
        'Sensitive values require a secure HTTPS website. Enter this value manually if appropriate.',
      );
    if (field.populated && selection.overwrite !== true)
      throw new Error('Confirm replacement of the existing value.');
    return { selection, field, candidate };
  });
  const byFrame = new Map<number, typeof approvals>();
  for (const approval of approvals) {
    const frame = frameOf(approval.field);
    byFrame.set(frame, [...(byFrame.get(frame) ?? []), approval]);
  }
  const results = (
    await Promise.all(
      [...byFrame].map(([frameId, items]) =>
        sendAgent<FillResult[]>(
          plan.tabId,
          'fill',
          {
            documentToken: plan.frames[frameId]?.documentToken,
            items: items.map(({ field, candidate, selection }) => ({
              fieldId: field.id,
              signature: field.signature,
              value: candidate.value,
              overwrite: selection.overwrite === true,
            })),
          },
          frameId,
        ).catch((error: unknown) =>
          items.map(({ field }) => ({
            fieldId: field.id,
            ok: false,
            reason: error instanceof Error ? error.message : 'Frame unavailable',
          })),
        ),
      ),
    )
  ).flat();
  const completed = new Set(results.filter((result) => result.ok).map((result) => result.fieldId));
  if (completed.size) {
    for (const { selection, field, candidate } of approvals) {
      if (!completed.has(field.id)) continue;
      const entry = snapshot.data.entries.find((item) => item.id === candidate.entryId);
      if (entry) entry.lastUsedAt = Date.now();
      if (selection.remember === true) {
        rememberMapping(snapshot.data, originOf(plan, field), field, candidate.entryId, candidate.key);
      }
    }
    await saveVault(snapshot);
  }
  return results;
}
/**
 * What one-click autofill writes without asking. The user reviews everything in the page panel,
 * so a clear, non-sensitive best match is filled; close calls are left as one-click suggestions.
 */
function autoChoice(item: ReviewField) {
  const top = item.candidates[0];
  if (
    !top ||
    !item.field.supported ||
    item.field.populated ||
    item.field.type === 'checkbox' ||
    top.sensitive
  )
    return undefined;
  if (item.status === 'ready') return top;
  const rival = item.candidates.find((candidate) => candidate.value !== top.value);
  const margin = rival ? top.score - rival.score : Infinity;
  const needed = top.explanation === 'Local semantic similarity' ? 85 : 80;
  return top.score >= needed && margin >= 6 ? top : undefined;
}
const reasons: Record<string, string> = {
  'Previously confirmed mapping': 'you picked this here before',
  'Browser autocomplete attribute': "the site's autofill hint",
  'Exact field label or alias': 'matched the label',
  'Matching field attribute': "matched the field's name",
  'Related field wording': 'similar wording',
  'Similar field wording': 'similar wording',
  'Compatible input type': 'the input type',
  'Local semantic similarity': 'meaning of the question',
};
/** "Mythos · Organisation — matched the label · card 2": shown under a filled field. */
function explain(candidate: Candidate, field: FieldDescriptor): string {
  const how = reasons[candidate.explanation] ?? candidate.explanation.toLowerCase();
  const card = field.repeat !== undefined ? ` · card ${field.repeat + 1}` : '';
  return `${candidate.label} — ${how}${card}`;
}
/** Everything the on-page review panel needs: what was filled, what needs one click, what is empty. */
interface Attachment {
  field: FieldDescriptor;
  choices: VaultDocument[];
  attached?: VaultDocument;
  result?: FillResult;
}
/** Upload fields of the plan: attach the one fitting document (or the one chosen on this site before). */
async function attachDocuments(planId: string): Promise<Attachment[]> {
  const plan = await getPlan(planId);
  const { data } = await readVault(false);
  const uploads = plan.fields.filter((field) => field.accept !== undefined);
  return Promise.all(
    uploads.map(async (field) => {
      const { choices, auto } = documentChoices(field, data.documents, originOf(plan, field));
      if (!auto || field.populated) return { field, choices };
      const result = await sendAgent<FillResult>(
        plan.tabId,
        'attach',
        { fieldId: field.id, name: auto.name, mime: auto.mime, data: auto.data },
        frameOf(field),
      ).catch((error: Error): FillResult => ({ fieldId: field.id, ok: false, reason: error.message }));
      return { field, choices, attached: auto, result };
    }),
  );
}
/** Attach the document the user picked in the review panel, and remember the choice for this site. */
async function attachChosen(tabId: number, fieldId: unknown, documentId: unknown): Promise<FillResult> {
  const key = PLAN_PREFIX + tabId;
  const plan = (await browser.storage.session.get(key))[key] as Plan | undefined;
  const field = plan?.fields.find((item) => item.id === fieldId && item.accept !== undefined);
  if (!plan || !field) throw new Error('Scan the form again.');
  const snapshot = await readVault();
  const doc = snapshot.data.documents.find((item) => item.id === documentId);
  if (!doc) throw new Error('That document is no longer in IntelliFill.');
  if (!accepts(field.accept, doc)) throw new Error(`This field does not take ${doc.name}.`);
  const result = await sendAgent<FillResult>(
    tabId,
    'attach',
    { fieldId: field.id, name: doc.name, mime: doc.mime, data: doc.data },
    frameOf(field),
  );
  if (result.ok) {
    const origin = originOf(plan, field);
    doc.lastUsedAt = Date.now();
    doc.usedOn = { ...doc.usedOn, [origin]: doc.lastUsedAt };
    const current = plan.revision === snapshot.revision;
    const saved = await saveVault(snapshot);
    if (current) await browser.storage.session.set({ [key]: { ...plan, revision: saved.revision } });
  }
  return result;
}
const documentDetail = (doc: VaultDocument) =>
  [`${Math.max(1, Math.ceil(doc.size / 1024))} KB`, ...doc.tags].join(' · ');
function uploadRow({ field, choices, attached, result }: Attachment): ReportRow {
  const filled = !!(attached && result?.ok);
  return {
    fieldId: field.id,
    label: field.label || field.placeholder || field.name || 'Upload',
    type: 'file',
    required: field.required,
    options: [],
    state: filled ? 'filled' : attached ? 'failed' : choices.length ? 'suggested' : 'empty',
    frameId: frameOf(field),
    value: filled ? attached!.name : '',
    why: filled ? (choices.length > 1 ? 'Chosen here before' : 'Your only matching document') : undefined,
    suggestions: [],
    documents: choices.map((doc) => ({ id: doc.id, name: doc.name, detail: documentDetail(doc) })),
  };
}
function autofillReport(
  scanned: ScanResult,
  selections: Selection[],
  results: FillResult[],
  uploads: Attachment[] = [],
): AutofillReport {
  const outcome = new Map(results.map((result) => [result.fieldId, result]));
  const rows: ReportRow[] = scanned.fields
    .filter(
      (item) =>
        item.field.supported &&
        item.status !== 'populated' &&
        item.field.type !== 'checkbox' &&
        item.field.type !== 'contenteditable',
    )
    .map(({ field, candidates }) => {
      const chosen = selections.find((selection) => selection.fieldId === field.id);
      const result = outcome.get(field.id);
      const seen = new Set<string>();
      const suggestions = candidates
        .filter(
          (candidate) => candidate.compatible && !seen.has(candidate.value) && seen.add(candidate.value),
        )
        .slice(0, 4)
        .map((candidate) => ({ value: candidate.value, source: candidate.label }));
      const filled = chosen && result?.ok;
      const used = filled
        ? candidates.find((c) => c.entryId === chosen.entryId && c.key === chosen.key)
        : undefined;
      return {
        fieldId: field.id,
        label: field.label || field.placeholder || field.name || 'Unnamed field',
        type: field.type,
        required: field.required,
        options: field.options,
        state: filled ? 'filled' : chosen ? 'failed' : suggestions.length ? 'suggested' : 'empty',
        frameId: frameOf(field),
        value: used?.value ?? '',
        why: used ? explain(used, field) : undefined,
        suggestions,
      };
    });
  rows.push(...uploads.map(uploadRow));
  return {
    filled: rows.filter((row) => row.state === 'filled').length,
    total: rows.length,
    rows,
  };
}
async function captureAnswers(plan: Plan): Promise<CapturedAnswer[]> {
  const answers = (
    await Promise.all(
      Object.entries(plan.frames).map(([frameId, frame]) =>
        sendAgent<CapturedAnswer[]>(
          plan.tabId,
          'capture',
          { documentToken: frame.documentToken },
          Number(frameId),
        ),
      ),
    )
  ).flat();
  if (!Array.isArray(answers) || answers.length > plan.fields.length)
    throw new Error('Invalid captured fields.');
  return answers.filter(
    (answer) =>
      plan.fields.some((field) => field.id === answer.fieldId && field.supported) &&
      typeof answer.value === 'string' &&
      answer.value.length <= 8000 &&
      typeof answer.label === 'string',
  );
}
async function learn(planId: string, selected: CapturedAnswer[]): Promise<number> {
  const plan = await getPlan(planId);
  const snapshot = await readVault();
  if (snapshot.data.activeProfileId !== plan.profileId) throw new Error('Profile changed. Scan again.');
  if (!Array.isArray(selected) || !selected.length || selected.length > plan.fields.length)
    throw new Error('Select answers to save.');
  const current = await captureAnswers(plan);
  const ids = new Set<string>();
  for (const answer of selected) {
    if (
      !answer ||
      ids.has(answer.fieldId) ||
      !current.some((item) => item.fieldId === answer.fieldId && item.value === answer.value)
    )
      throw new Error('An answer changed. Preview the current values again.');
    ids.add(answer.fieldId);
  }
  let count = 0;
  for (const answer of selected) {
    const field = plan.fields.find((item) => item.id === answer.fieldId)!;
    if (learnAnswer(snapshot.data, originOf(plan, field), field, answer.value)) count++;
  }
  if (count) await saveVault(snapshot);
  return count;
}
async function openVault() {
  await browser.tabs.create({ url: browser.runtime.getURL('/dashboard.html') });
}
async function openReview(tabId: number) {
  try {
    await browser.sidePanel.open({ tabId });
  } catch {
    await browser.tabs.create({ url: new URL(`?tab=${tabId}`, browser.runtime.getURL('/review.html')).href });
  }
}
async function dispatch(action: string, args: unknown[]): Promise<unknown> {
  switch (action) {
    case 'status': {
      const status = await vaultStatus();
      if (!status.unlocked) await clearPlans();
      return status;
    }
    case 'create':
      if (typeof args[0] === 'string') return createVault(args[0]);
      break;
    case 'unlock':
      if (typeof args[0] === 'string') return unlockVault(args[0]);
      break;
    case 'lock':
      await lockVault();
      await clearPlans();
      await closeSemantic();
      return;
    case 'read':
      return readVault();
    case 'save':
      return saveVault(args[0] as VaultSnapshot);
    case 'backup':
      return exportBackup();
    case 'restore':
      if (typeof args[0] === 'string' && typeof args[1] === 'string') {
        const result = await restoreBackup(args[0], args[1]);
        await clearPlans();
        return result;
      }
      break;
    case 'scan':
      return scan(typeof args[0] === 'number' ? args[0] : undefined);
    case 'capture': {
      const plan = await getPlan(args[0] as string);
      const vault = await readVault();
      if (vault.data.activeProfileId !== plan.profileId) throw new Error('Profile changed. Scan again.');
      return captureAnswers(plan);
    }
    case 'learn':
      return learn(args[0] as string, args[1] as CapturedAnswer[]);
    case 'manual': {
      const plan = await getPlan(args[0] as string);
      const vault = await readVault();
      const field = plan.fields.find((item) => item.id === args[1]);
      if (!field || vault.revision !== plan.revision) throw new Error('Scan the form again.');
      return manualCandidates(field, vault.data);
    }
    case 'fill':
      return fill(args[0] as string, args[1] as Selection[]);
    case 'undo': {
      await readVault();
      const tab = await getTab(typeof args[0] === 'number' ? args[0] : undefined);
      const key = PLAN_PREFIX + tab.id;
      const plan = (await browser.storage.session.get(key))[key] as Plan | undefined;
      const frames = plan ? Object.keys(plan.frames).map(Number) : [0];
      return (
        await Promise.all(
          frames.map((frameId) =>
            sendAgent<FillResult[]>(tab.id, 'undo', {}, frameId).catch((): FillResult[] => []),
          ),
        )
      ).flat();
    }
    case 'focus': {
      await readVault();
      const plan = await getPlan(args[0] as string);
      const field = plan.fields.find((item) => item.id === args[1]);
      if (field) return sendAgent(plan.tabId, 'focus', { fieldId: field.id }, frameOf(field));
      break;
    }
    case 'openVault':
      return openVault();
  }
  throw new Error('Invalid extension request.');
}
export default defineBackground(() => {
  let pending: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const result = pending.then(task, task);
    pending = result.catch(() => undefined);
    return result;
  };
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (
      message?.channel === 'intellifill-autofill' &&
      sender.id === browser.runtime.id &&
      sender.tab?.id !== undefined &&
      sender.frameId === 0 &&
      /^https?:\/\//.test(sender.url ?? '')
    ) {
      const tabId = sender.tab.id;
      void serial(async () => {
        if (!(await vaultStatus()).unlocked) {
          await openVault();
          throw new Error('Add your information in IntelliFill, then return here.');
        }
        const scanned = await scan(tabId);
        // Fields the rules could not place get the local semantic model before anything is filled.
        let fields = scanned.fields;
        if (fields.some((item) => item.field.supported && item.status === 'attention'))
          fields = await scanDeadline(semanticMatches(scanned.id), 'semantic timeout').catch(() => fields);
        const reviewed = { ...scanned, fields };
        const selections = fields.flatMap((item) => {
          const choice = autoChoice(item);
          return choice
            ? [
                {
                  fieldId: item.field.id,
                  entryId: choice.entryId,
                  key: choice.key,
                  overwrite: false,
                  sensitiveConfirmed: false,
                  remember: item.status === 'ready',
                },
              ]
            : [];
        });
        const results = selections.length ? await fill(scanned.id, selections) : [];
        const uploads = await attachDocuments(scanned.id).catch((): Attachment[] => []);
        return autofillReport(reviewed, selections, results, uploads);
      }).then(
        (value) => respond({ ok: true, value }),
        (error) =>
          respond({ ok: false, error: error instanceof Error ? error.message : 'Unable to fill this form.' }),
      );
      return true;
    }
    if (
      message?.channel === 'intellifill-learn' &&
      sender.id === browser.runtime.id &&
      sender.tab?.id !== undefined &&
      /^https?:\/\//.test(sender.url ?? '')
    ) {
      const tabId = sender.tab.id;
      const frameId = sender.frameId ?? 0;
      // Embedded forms learn under their own site, matching how they are filled.
      const origin = new URL(sender.url!).origin;
      void serial(async () => {
        const key = PLAN_PREFIX + tabId;
        const plan = (await browser.storage.session.get(key))[key] as Plan | undefined;
        if (!(await vaultStatus()).unlocked) return false;
        const field = message.field as FieldDescriptor;
        const value = message.value;
        if (
          !field?.supported ||
          typeof field.signature !== 'string' ||
          typeof field.label !== 'string' ||
          typeof value !== 'string' ||
          !value.trim() ||
          value.length > 8000
        )
          return false;
        const snapshot = await readVault();
        const outcome = learnAnswer(snapshot.data, origin, field, value);
        if (outcome) {
          const saved = await saveVault(snapshot);
          if (
            plan?.frames?.[frameId]?.origin === origin &&
            plan.frames[frameId].documentToken === message.documentToken &&
            plan.revision === snapshot.revision
          )
            await browser.storage.session.set({ [key]: { ...plan, revision: saved.revision } });
          // Frames cannot show reliable overlays (auto-sized iframes scroll with the page), so the top page tells the user.
          if (frameId !== 0 && outcome.kind !== 'known')
            void sendAgent(tabId, 'saved', { label: outcome.label }).catch(() => undefined);
          return outcome;
        }
        return false;
      }).then(
        (saved) => respond({ ok: true, saved }),
        () => respond({ ok: false }),
      );
      return true;
    }
    if (
      message?.channel === 'intellifill-attach' &&
      sender.id === browser.runtime.id &&
      sender.tab?.id !== undefined &&
      sender.frameId === 0
    ) {
      const tabId = sender.tab.id;
      void serial(() => attachChosen(tabId, message.fieldId, message.documentId)).then(
        (value) => respond({ ok: true, value }),
        (error) =>
          respond({ ok: false, error: error instanceof Error ? error.message : 'Unable to attach.' }),
      );
      return true;
    }
    if (
      message?.channel === 'intellifill-frame' &&
      sender.id === browser.runtime.id &&
      sender.tab?.id !== undefined &&
      sender.frameId === 0 &&
      typeof message.frameId === 'number' &&
      message.frameId > 0 &&
      ['setValue', 'read', 'focus', 'learn', 'undo'].includes(message.op)
    ) {
      // The review panel lives on the top page; it edits fields of embedded forms through here.
      const tabId = sender.tab.id;
      void (async () => {
        const key = PLAN_PREFIX + tabId;
        const plan = (await browser.storage.session.get(key))[key] as Plan | undefined;
        const frameId = message.frameId as number;
        if (!plan?.frames[frameId]) throw new Error('Scan the form again.');
        const owns = (id: unknown) =>
          typeof id === 'string' &&
          plan.fields.some((field) => field.id === id && frameOf(field) === frameId);
        if (['setValue', 'focus', 'learn'].includes(message.op) && !owns(message.fieldId))
          throw new Error('Scan the form again.');
        if (message.op === 'setValue' && (typeof message.value !== 'string' || message.value.length > 8000))
          throw new Error('Invalid value.');
        if (message.op === 'read' && (!Array.isArray(message.ids) || !message.ids.every(owns)))
          throw new Error('Scan the form again.');
        return sendAgent(
          tabId,
          message.op,
          { fieldId: message.fieldId, value: message.value, ids: message.ids },
          frameId,
        );
      })().then(
        (value) => respond({ ok: true, value }),
        (error) =>
          respond({ ok: false, error: error instanceof Error ? error.message : 'Frame unavailable' }),
      );
      return true;
    }
    if (
      message?.channel === 'intellifill-relay' &&
      sender.id === browser.runtime.id &&
      sender.tab?.id !== undefined &&
      sender.frameId !== undefined &&
      sender.frameId > 0
    ) {
      // An embedded frame found a form or saw an edit: the top page shows the prompt and keeps the panel current.
      const tabId = sender.tab.id;
      if (message.kind === 'form') void sendAgent(tabId, 'prompt').catch(() => undefined);
      else if (
        message.kind === 'edited' &&
        typeof message.fieldId === 'string' &&
        message.fieldId.length < 100 &&
        typeof message.value === 'string' &&
        message.value.length <= 8000
      )
        void sendAgent(tabId, 'edited', {
          fieldId: message.fieldId,
          value: message.value,
          frameId: sender.frameId,
        }).catch(() => undefined);
      return;
    }
    if (
      message?.channel === 'intellifill-inline' &&
      sender.id === browser.runtime.id &&
      sender.tab?.id !== undefined &&
      typeof message.fieldId === 'string' &&
      message.fieldId.length < 100
    ) {
      // This page-facing command can open a trusted review UI only. It cannot access vault data.
      const tabId = sender.tab.id;
      void browser.tabs.create({
        url: new URL(
          `?tab=${tabId}&field=${encodeURIComponent(message.fieldId)}`,
          browser.runtime.getURL('/review.html'),
        ).href,
      });
      return;
    }
    if (
      !trustedSender(sender) ||
      message?.channel !== 'intellifill-ui' ||
      typeof message.action !== 'string' ||
      !Array.isArray(message.args)
    )
      return;
    const request =
      message.action === 'semantic'
        ? semanticMatches(message.args[0])
        : serial(() => dispatch(message.action, message.args));
    void request.then(
      (value) => respond({ ok: true, value }),
      (error) =>
        respond({ ok: false, error: error instanceof Error ? error.message : 'Extension request failed.' }),
    );
    return true;
  });
  browser.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') void openVault();
    void browser.scripting
      .unregisterContentScripts({ ids: ['intellifill-permitted-sites'] })
      .catch(() => undefined);
  });
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'intellifill-lock')
      void serial(async () => {
        await expireVault();
        if (!(await vaultStatus()).unlocked) {
          await clearPlans();
          await closeSemantic();
        }
      });
  });
  browser.tabs.onRemoved.addListener((tabId) => {
    void browser.storage.session.remove(PLAN_PREFIX + tabId);
  });
  browser.tabs.onUpdated.addListener((tabId, change) => {
    if (change.status === 'loading') void browser.storage.session.remove(PLAN_PREFIX + tabId);
  });
  browser.commands.onCommand.addListener((command, tab) => {
    if (command === 'vault') {
      void openVault();
      return;
    }
    if (tab?.id !== undefined) void openReview(tab.id);
  });
});
