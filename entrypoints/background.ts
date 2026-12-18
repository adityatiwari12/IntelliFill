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
import { manualCandidates, reviewField } from '../core/matching';
import type {
  AutofillReport,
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

interface Plan {
  id: string;
  tabId: number;
  origin: string;
  profileId: string;
  revision: number;
  documentToken: string;
  fields: FieldDescriptor[];
  scannedAt: number;
}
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
async function sendAgent<T>(tabId: number, action: string, extra: Record<string, unknown> = {}): Promise<T> {
  const response = (await browser.tabs.sendMessage(
    tabId,
    { channel: 'intellifill-agent', action, ...extra },
    { frameId: 0 },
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
  await Promise.allSettled(keys.map((key) => sendAgent(Number(key.slice(PLAN_PREFIX.length)), 'dispose')));
  if (keys.length) await browser.storage.session.remove(keys);
}
async function scan(tabId?: number): Promise<ScanResult> {
  const vault = await readVault();
  const tab = await getTab(tabId);
  try {
    await scanDeadline(
      browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['/form-agent.js'] }),
      'Website is taking too long to respond.',
    );
  } catch {
    throw new Error(
      'Website access is unavailable. Click the extension toolbar icon on that website, or grant site access.',
    );
  }
  const { fields, documentToken } = await scanDeadline(
    sendAgent<{ fields: FieldDescriptor[]; documentToken: string }>(tab.id, 'scan'),
    'The form took too long to scan. Wait for the website to finish loading and scan again.',
  );
  if (!Array.isArray(fields) || fields.length > 500 || typeof documentToken !== 'string')
    throw new Error('Invalid form response.');
  const plan: Plan = {
    id: crypto.randomUUID(),
    tabId: tab.id,
    origin: tab.origin,
    profileId: vault.data.activeProfileId,
    revision: vault.revision,
    documentToken,
    fields,
    scannedAt: Date.now(),
  };
  await browser.storage.session.set({ [PLAN_PREFIX + tab.id]: plan });
  const reviewed = fields.map((field) => reviewField(field, vault.data, tab.origin));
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
  const reviewed = plan.fields.map((field) => reviewField(field, snapshot.data, plan.origin));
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
      ...reviewField(field, snapshot.data, plan.origin).candidates,
      ...manualCandidates(field, snapshot.data),
    ].find((item) => item.entryId === selection.entryId && item.key === selection.key);
    if (!candidate || !candidate.compatible) throw new Error('Selected value is no longer compatible.');
    if (candidate.sensitive && selection.sensitiveConfirmed !== true)
      throw new Error('Confirm the sensitive field explicitly.');
    if (candidate.sensitive && !plan.origin.startsWith('https://'))
      throw new Error(
        'Sensitive values require a secure HTTPS website. Enter this value manually if appropriate.',
      );
    if (field.populated && selection.overwrite !== true)
      throw new Error('Confirm replacement of the existing value.');
    return { selection, field, candidate };
  });
  const results = await sendAgent<FillResult[]>(plan.tabId, 'fill', {
    documentToken: plan.documentToken,
    items: approvals.map(({ field, candidate, selection }) => ({
      fieldId: field.id,
      signature: field.signature,
      value: candidate.value,
      overwrite: selection.overwrite === true,
    })),
  });
  const completed = new Set(results.filter((result) => result.ok).map((result) => result.fieldId));
  if (completed.size) {
    for (const { selection, field, candidate } of approvals) {
      if (!completed.has(field.id)) continue;
      const entry = snapshot.data.entries.find((item) => item.id === candidate.entryId);
      if (entry) entry.lastUsedAt = Date.now();
      if (selection.remember === true) {
        rememberMapping(snapshot.data, plan.origin, field, candidate.entryId, candidate.key);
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
/** Everything the on-page review panel needs: what was filled, what needs one click, what is empty. */
function autofillReport(scanned: ScanResult, selections: Selection[], results: FillResult[]): AutofillReport {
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
      return {
        fieldId: field.id,
        label: field.label || field.placeholder || field.name || 'Unnamed field',
        type: field.type,
        required: field.required,
        options: field.options,
        state: filled ? 'filled' : chosen ? 'failed' : suggestions.length ? 'suggested' : 'empty',
        value: filled
          ? (candidates.find((c) => c.entryId === chosen.entryId && c.key === chosen.key)?.value ?? '')
          : '',
        suggestions,
      };
    });
  return {
    filled: rows.filter((row) => row.state === 'filled').length,
    total: rows.length,
    rows,
  };
}
async function captureAnswers(plan: Plan): Promise<CapturedAnswer[]> {
  const answers = await sendAgent<CapturedAnswer[]>(plan.tabId, 'capture', {
    documentToken: plan.documentToken,
  });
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
    if (learnAnswer(snapshot.data, plan.origin, field, answer.value)) count++;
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
      return sendAgent(tab.id, 'undo');
    }
    case 'focus': {
      await readVault();
      const plan = await getPlan(args[0] as string);
      if (plan.fields.some((field) => field.id === args[1]))
        return sendAgent(plan.tabId, 'focus', { fieldId: args[1] });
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
        return autofillReport(reviewed, selections, results);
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
      sender.frameId === 0 &&
      sender.url?.startsWith('http')
    ) {
      const tabId = sender.tab.id;
      const origin = new URL(sender.url).origin;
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
            plan?.origin === origin &&
            plan.documentToken === message.documentToken &&
            plan.revision === snapshot.revision
          )
            await browser.storage.session.set({ [key]: { ...plan, revision: saved.revision } });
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
      message?.channel === 'intellifill-inline' &&
      sender.id === browser.runtime.id &&
      sender.tab?.id !== undefined &&
      sender.frameId === 0 &&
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
