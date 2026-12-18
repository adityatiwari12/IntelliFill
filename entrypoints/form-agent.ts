import { browser } from 'wxt/browser';
import { FormSession } from '../core/dom';
import type { AutofillReport } from '../core/types';
import { ReviewPanel } from '../ui/page-panel';

export default defineUnlistedScript(() => {
  const scope = globalThis as typeof globalThis & { __intelliFillAgent?: boolean };
  if (scope.__intelliFillAgent) return;
  scope.__intelliFillAgent = true;
  const session = new FormSession();
  let panel: ReviewPanel | undefined;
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
  function openPanel(report: AutofillReport) {
    panel?.host.remove();
    panel = new ReviewPanel(report, {
      setValue: (id, value) => session.setValue(id, value),
      read: (id) => session.read(id),
      focus: (id) => session.focus(id),
      learn: learnField,
      undo: () => session.undo(),
      refill: requestAutofill,
      onClose: () => {
        panel = undefined;
      },
    });
    document.body.append(panel.host);
    panel.focusFirst();
  }
  let promptHost: HTMLDivElement | undefined;
  let promptShown = false;
  let promptUrl = location.href;
  let detectionTimer: ReturnType<typeof setTimeout> | undefined;
  function showAutofillPrompt() {
    if (promptUrl !== location.href) {
      promptHost?.remove();
      promptHost = undefined;
      promptUrl = location.href;
      promptShown = false;
    }
    if (promptShown || !document.body || !session.hasForm()) return;
    promptShown = true;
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
    if (!document.body) return;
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
          if (!panel && response?.ok && response.saved && response.saved.kind !== 'known')
            showSaved(response.saved.label);
        })
        .catch(() => undefined);
  }
  function learnEdited(event: Event) {
    if (!event.isTrusted) return;
    const control = event.composedPath()[0];
    learnControl(control);
    const id = panel && control instanceof HTMLElement ? session.idOf(control) : undefined;
    if (id && panel?.has(id)) panel.sync(id);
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
      const id = panel ? session.idOf(group) : undefined;
      if (id && panel?.has(id)) panel.sync(id);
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
          value = session.scan();
          learningEnabled = true;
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
