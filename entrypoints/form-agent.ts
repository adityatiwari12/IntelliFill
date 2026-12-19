import { browser } from 'wxt/browser';
import { FormSession } from '../core/dom';
import type { AutofillReport, FillResult } from '../core/types';
import { ReviewPanel } from '../ui/page-panel';

export default defineUnlistedScript(() => {
  const scope = globalThis as typeof globalThis & { __intelliFillAgent?: boolean };
  if (scope.__intelliFillAgent) return;
  scope.__intelliFillAgent = true;
  const session = new FormSession();
  // Embedded frames (job-board iframes and the like) do the form work; the top page hosts all IntelliFill UI,
  // because an auto-sized iframe scrolls with the page and its fixed overlays would sit off-screen.
  const isTop = window === window.top;
  let panel: ReviewPanel | undefined;
  /** Fields of the open review that live in embedded frames, with their last known values. */
  const remote = new Map<string, { frameId: number; value: string }>();
  async function frameOp<T>(frameId: number, op: string, extra: Record<string, unknown> = {}): Promise<T> {
    const result = (await browser.runtime.sendMessage({
      channel: 'intellifill-frame',
      frameId,
      op,
      ...extra,
    })) as { ok: boolean; value?: T; error?: string } | undefined;
    if (!result?.ok) throw new Error(result?.error || 'The embedded form is unavailable.');
    return result.value as T;
  }
  async function requestAutofill(): Promise<AutofillReport> {
    const result = (await browser.runtime.sendMessage({ channel: 'intellifill-autofill' })) as {
      ok: boolean;
      value?: AutofillReport;
      error?: string;
    };
    if (!result?.ok || !result.value) throw new Error(result?.error || 'Unable to autofill. Try again.');
    return result.value;
  }
  async function learnField(fieldId: string): Promise<boolean> {
    const captured = session.captureById(fieldId);
    if (!captured) return false;
    const response = (await browser.runtime
      .sendMessage({ channel: 'intellifill-learn', documentToken: session.documentToken, ...captured })
      .catch(() => undefined)) as { ok?: boolean; saved?: false | { kind: string } } | undefined;
    return !!(response?.ok && response.saved && response.saved.kind !== 'known');
  }
  function trackRemote(report: AutofillReport) {
    remote.clear();
    for (const row of report.rows)
      if (row.frameId) remote.set(row.fieldId, { frameId: row.frameId, value: row.value });
    return report;
  }
  function openPanel(report: AutofillReport) {
    panel?.host.remove();
    trackRemote(report);
    panel = new ReviewPanel(report, {
      setValue: async (id, value) => {
        const field = remote.get(id);
        if (!field) return session.setValue(id, value);
        const result = await frameOp<FillResult>(field.frameId, 'setValue', { fieldId: id, value }).catch(
          (error: Error): FillResult => ({ fieldId: id, ok: false, reason: error.message }),
        );
        if (result.ok) field.value = value;
        return result;
      },
      read: (id) => (remote.has(id) ? remote.get(id)!.value : session.read(id)),
      focus: (id) => {
        const field = remote.get(id);
        if (field) void frameOp(field.frameId, 'focus', { fieldId: id }).catch(() => undefined);
        else session.focus(id);
      },
      learn: (id) => {
        const field = remote.get(id);
        return field
          ? frameOp<boolean>(field.frameId, 'learn', { fieldId: id }).catch(() => false)
          : learnField(id);
      },
      undo: async () => {
        const results = session.undo();
        const frames = new Map<number, string[]>();
        for (const [id, field] of remote)
          frames.set(field.frameId, [...(frames.get(field.frameId) ?? []), id]);
        for (const [frameId, ids] of frames) {
          results.push(...(await frameOp<FillResult[]>(frameId, 'undo').catch((): FillResult[] => [])));
          const values = await frameOp<Record<string, string | null>>(frameId, 'read', { ids }).catch(
            () => ({}) as Record<string, string | null>,
          );
          for (const id of ids) remote.get(id)!.value = values[id] ?? '';
        }
        return results;
      },
      attach: async (id, documentId) => {
        // The background holds the documents and routes the file to whichever frame owns the field.
        const response = (await browser.runtime.sendMessage({
          channel: 'intellifill-attach',
          fieldId: id,
          documentId,
        })) as { ok: boolean; value?: FillResult; error?: string } | undefined;
        if (!response?.ok || !response.value) throw new Error(response?.error || 'Unable to attach.');
        const field = remote.get(id);
        if (field && response.value.ok)
          field.value = await frameOp<Record<string, string | null>>(field.frameId, 'read', { ids: [id] })
            .then((values) => values[id] ?? '')
            .catch(() => field.value);
        return response.value;
      },
      refill: async () => trackRemote(await requestAutofill()),
      onClose: () => {
        panel = undefined;
        remote.clear();
      },
    });
    document.body.append(panel.host);
    panel.focusFirst();
  }
  let promptHost: HTMLDivElement | undefined;
  let promptShown = false;
  let promptUrl = location.href;
  let detectionTimer: ReturnType<typeof setTimeout> | undefined;
  function showAutofillPrompt(force = false) {
    if (promptUrl !== location.href) {
      promptHost?.remove();
      promptHost = undefined;
      promptUrl = location.href;
      promptShown = false;
    }
    if (promptShown || !document.body || !(force || session.hasForm())) return;
    promptShown = true;
    if (!isTop) {
      // Let the top page offer autofill; it fills this frame too.
      void browser.runtime.sendMessage({ channel: 'intellifill-relay', kind: 'form' }).catch(() => undefined);
      return;
    }
    if (panel) return;
    promptHost = document.createElement('div');
    promptHost.dataset.intellifillAutofill = 'true';
    promptHost.style.cssText =
      'position:fixed;right:20px;top:20px;z-index:2147483647;width:min(320px,calc(100vw - 40px));';
    const root = promptHost.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      *{box-sizing:border-box}section{font:13px/1.5 system-ui,sans-serif;color:#f4f4f5;background:#18181b;border:1px solid #3f3f46;border-radius:12px;padding:15px;box-shadow:0 8px 28px #0004}header{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;font-weight:700}header span{color:#a5b4fc}p{margin:0 0 12px;color:#d4d4d8}button{font:inherit;cursor:pointer;border:0;border-radius:6px;padding:8px 12px}button:focus-visible{outline:2px solid #fff;outline-offset:2px}.fill{width:100%;color:#18181b;background:#a5b4fc;font-weight:650}.fill:disabled{opacity:.7;cursor:wait}.close{padding:2px 7px;color:#d4d4d8;background:transparent;font-size:18px}
    `;
    const section = document.createElement('section');
    section.setAttribute('role', 'region');
    section.setAttribute('aria-label', 'IntelliFill form detected');
    const header = document.createElement('header');
    const brand = document.createElement('strong');
    brand.append('Intelli');
    const accent = document.createElement('span');
    accent.textContent = 'Fill';
    brand.append(accent);
    const close = document.createElement('button');
    close.className = 'close';
    close.type = 'button';
    close.setAttribute('aria-label', 'Dismiss IntelliFill');
    close.textContent = '×';
    header.append(brand, close);
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = 'Form detected. Fill your saved information in one click.';
    const button = document.createElement('button');
    button.className = 'fill';
    button.type = 'button';
    button.textContent = 'Autofill form';
    section.append(header, status, button);
    root.append(style, section);
    close.addEventListener('click', (event) => {
      if (event.isTrusted) promptHost?.remove();
    });
    button.addEventListener('click', async (event) => {
      if (!event.isTrusted) return;
      button.disabled = true;
      status.textContent = 'Matching your information…';
      try {
        openPanel(await requestAutofill());
        promptHost?.remove();
      } catch (error) {
        status.textContent = (error as Error).message;
      } finally {
        button.disabled = false;
      }
    });
    document.body.append(promptHost);
  }
  function scheduleDetection() {
    if (detectionTimer || (promptShown && promptUrl === location.href)) return;
    detectionTimer = setTimeout(() => {
      detectionTimer = undefined;
      showAutofillPrompt();
    }, 350);
  }
  const detectionObserver = new MutationObserver(scheduleDetection);
  if (document.body)
    detectionObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'aria-hidden', 'style', 'class'],
    });
  window.addEventListener('popstate', scheduleDetection);
  scheduleDetection();
  // Set after an explicit scan: the user asked IntelliFill to work on this page, so any
  // supported control (including rich text) may be learned from.
  let learningEnabled = false;
  const edited = new Set<HTMLElement>();
  const formControls =
    'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=search]), textarea, select';
  /** Learn without a scan only from real forms: never logins, search boxes, chat or editors. */
  function autoLearnable(control: HTMLElement): boolean {
    if (learningEnabled) return true;
    if (!(
      control instanceof HTMLInputElement ||
      control instanceof HTMLTextAreaElement ||
      control instanceof HTMLSelectElement ||
      control.matches('[role="radiogroup"], [role="listbox"]')
    ))
      return false;
    if (control.closest('[role="search"], [contenteditable="true"]')) return false;
    // A login (password plus a username or two) teaches nothing worth keeping.
    const scope: ParentNode = control.closest('form') ?? document;
    const fields = scope.querySelectorAll(`${formControls}`).length;
    const passwords = scope.querySelectorAll('input[type="password"]').length;
    if (passwords && fields - passwords < 3) return false;
    if (scope !== document) return fields - passwords >= 2;
    return !(control instanceof HTMLTextAreaElement) && session.hasForm();
  }
  document.addEventListener(
    'input',
    (event) => {
      const control = event.composedPath()[0];
      if (event.isTrusted && control instanceof HTMLElement) edited.add(control);
    },
    true,
  );
  let toastHost: HTMLDivElement | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  const learnedLabels: string[] = [];
  const toastText = document.createElement('span');
  function showSaved(label: string) {
    if (!document.body || !isTop) return;
    if (!learnedLabels.includes(label)) learnedLabels.push(label);
    if (!toastHost) {
      toastHost = document.createElement('div');
      toastHost.dataset.intellifillSaved = 'true';
      toastHost.style.cssText =
        'position:fixed;right:20px;bottom:20px;z-index:2147483647;max-width:min(340px,calc(100vw - 40px));pointer-events:none;';
      const root = toastHost.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent =
        'div{font:13px/1.45 system-ui,sans-serif;color:#f4f4f5;background:#18181b;border:1px solid #3f3f46;border-left:3px solid #a5b4fc;border-radius:10px;padding:10px 14px;box-shadow:0 8px 28px #0004}strong{color:#a5b4fc}';
      const body = document.createElement('div');
      body.setAttribute('role', 'status');
      body.append(toastText);
      root.append(style, body);
      document.body.append(toastHost);
    }
    const strong = document.createElement('strong');
    strong.textContent = 'IntelliFill';
    const shown = learnedLabels.slice(-3).join(', ');
    const more = learnedLabels.length > 3 ? ` +${learnedLabels.length - 3} more` : '';
    toastText.replaceChildren(strong, ` saved ${shown}${more} for next time.`);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastHost?.remove();
      toastHost = undefined;
      learnedLabels.length = 0;
    }, 3200);
  }
  function learnControl(control: unknown) {
    if (!(control instanceof HTMLElement) || !edited.delete(control) || !autoLearnable(control)) return;
    const captured = session.captureEdited(control);
    if (captured)
      void browser.runtime
        .sendMessage({ channel: 'intellifill-learn', documentToken: session.documentToken, ...captured })
        .then((response: { ok?: boolean; saved?: false | { kind: string; label: string } } | undefined) => {
          if (!response?.ok || !response.saved || response.saved.kind === 'known') return;
          // With the review panel open, the field's own row says it was saved; otherwise a toast does.
          const id = session.idOf(control);
          if (id && panel?.has(id)) panel.saved(id);
          else showSaved(response.saved.label);
        })
        .catch(() => undefined);
  }
  function learnEdited(event: Event) {
    if (!event.isTrusted) return;
    const control = event.composedPath()[0];
    learnControl(control);
    if (control instanceof HTMLElement) syncPanel(control);
  }
  /** Keep the review panel in step with edits made directly on the page (or in an embedded frame). */
  function syncPanel(control: HTMLElement) {
    const id = session.idOf(control);
    if (!id) return;
    if (isTop) {
      if (panel?.has(id)) panel.sync(id);
      return;
    }
    void browser.runtime
      .sendMessage({
        channel: 'intellifill-relay',
        kind: 'edited',
        fieldId: id,
        value: session.read(id) ?? '',
      })
      .catch(() => undefined);
  }
  // Div-based radios and dropdowns (Google Forms and similar) fire no input/change events.
  document.addEventListener('click', (event) => {
    if (!event.isTrusted) return;
    const group = session.choiceGroup(event.composedPath()[0]);
    if (!group) return;
    // Let the page update aria-checked / aria-selected before reading the answer.
    setTimeout(() => {
      edited.add(group);
      learnControl(group);
      syncPanel(group);
    }, 60);
  });
  document.addEventListener('change', learnEdited, true);
  document.addEventListener('focusout', learnEdited, true);
  document.addEventListener(
    'submit',
    (event) => {
      if (!event.isTrusted) return;
      const form = event.target instanceof HTMLFormElement ? event.target : undefined;
      for (const control of [...edited])
        if (!form || form.contains(control) || control === document.activeElement) learnControl(control);
    },
    true,
  );
  let host: HTMLDivElement | undefined;
  let focusedId: string | undefined;
  let focusedControl: HTMLElement | undefined;
  function hideIcon() {
    host?.remove();
    host = undefined;
    focusedId = undefined;
    focusedControl = undefined;
  }
  function positionIcon() {
    if (!host || !focusedControl?.isConnected) {
      hideIcon();
      return;
    }
    const bounds = focusedControl.getBoundingClientRect();
    if (bounds.bottom < 0 || bounds.top > innerHeight) {
      host.style.visibility = 'hidden';
      return;
    }
    host.style.visibility = 'visible';
    host.style.left = `${Math.max(4, Math.min(innerWidth - 34, bounds.right + 4))}px`;
    host.style.top = `${Math.max(4, bounds.top + (bounds.height - 28) / 2)}px`;
  }
  document.addEventListener('focusin', (event) => {
    const control = event.composedPath()[0];
    if (!(control instanceof HTMLElement) || control === host || host?.contains(control)) return;
    const id = session.focusedField(control);
    hideIcon();
    if (!id) return;
    focusedControl = control;
    focusedId = id;
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;z-index:2147483646;width:28px;height:28px;';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent =
      'button{all:initial;display:grid;place-items:center;width:26px;height:26px;border:1px solid #818cf8;border-radius:7px;background:#17171c;color:#a5b4fc;font:bold 16px system-ui;cursor:pointer}button:focus-visible{outline:2px solid #818cf8;outline-offset:2px}button:hover{background:#292b4a}';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '✓';
    button.title = 'Review IntelliFill suggestions';
    button.setAttribute('aria-label', 'Review IntelliFill suggestions');
    button.addEventListener('pointerdown', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      if (event.isTrusted && focusedId)
        void browser.runtime.sendMessage({ channel: 'intellifill-inline', fieldId: focusedId });
    });
    root.append(style, button);
    document.body.append(host);
    positionIcon();
  });
  document.addEventListener('scroll', positionIcon, true);
  window.addEventListener('resize', positionIcon);
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || sender.tab || !message || message.channel !== 'intellifill-agent')
      return;
    void (async () => {
      try {
        let value: unknown;
        if (message.action === 'scan') {
          if (message.records && typeof message.records === 'object') await session.expand(message.records);
          value = { ...session.scan(), origin: location.origin };
          learningEnabled = true;
        } else if (message.action === 'setValue') value = session.setValue(message.fieldId, message.value);
        else if (message.action === 'attach')
          value = session.attach(message.fieldId, {
            name: message.name,
            mime: message.mime,
            data: message.data,
          });
        else if (message.action === 'read')
          value = Object.fromEntries(
            (message.ids as string[]).map((id) => [id, session.read(id) ?? null] as const),
          );
        else if (message.action === 'learn') value = await learnField(message.fieldId);
        else if (message.action === 'prompt') {
          if (isTop) showAutofillPrompt(true);
        } else if (message.action === 'saved') {
          if (typeof message.label === 'string') showSaved(message.label.slice(0, 120));
        } else if (message.action === 'edited') {
          const field = remote.get(message.fieldId);
          if (field && field.frameId === message.frameId && panel?.has(message.fieldId)) {
            field.value = message.value;
            panel.sync(message.fieldId);
          }
        } else if (message.action === 'capture') value = session.capture(message.documentToken);
        else if (message.action === 'fill') value = await session.fill(message.items, message.documentToken);
        else if (message.action === 'undo') value = session.undo();
        else if (message.action === 'focus') value = session.focus(message.fieldId);
        else if (message.action === 'dispose') {
          learningEnabled = false;
          hideIcon();
          value = session.dispose();
        } else throw new Error('Invalid request');
        respond({ ok: true, value });
      } catch (error) {
        respond({ ok: false, error: error instanceof Error ? error.message : 'Form request failed' });
      }
    })();
    return true;
  });
});
