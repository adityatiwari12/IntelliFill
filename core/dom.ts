import type { CapturedAnswer, FieldDescriptor, FillResult } from './types';
import { fieldSignature, formatValue } from './matching';

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLElement;
interface Located {
  control: Control;
  group: HTMLInputElement[];
  field: FieldDescriptor;
}
interface Original {
  control: Control;
  group: HTMLInputElement[];
  before: string;
  after: string;
  fieldId: string;
  signature: string;
}
const ariaChoice = '[role="radiogroup"], [role="listbox"]';
const selector = `input, textarea, select, [contenteditable="true"], [role="combobox"], [role="textbox"], ${ariaChoice}`;
/**
 * Visible text of a label with its parts kept apart: `Upload your resume<span>Optional</span>`
 * reads "Upload your resume Optional", not "resumeOptional".
 */
function spaced(node: Node | null | undefined): string {
  if (!node) return '';
  const parts: string[] = [];
  const walker = node.ownerDocument!.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  for (let current = walker.nextNode(); current; current = walker.nextNode())
    parts.push(current.nodeValue ?? '');
  return parts.join(' ');
}
const text = (value: string | null | undefined, limit = 300) =>
  (value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
function isInput(el: Control): el is HTMLInputElement {
  return el.tagName === 'INPUT';
}
function isSelect(el: Control): el is HTMLSelectElement {
  return el.tagName === 'SELECT';
}
function isTextArea(el: Control): el is HTMLTextAreaElement {
  return el.tagName === 'TEXTAREA';
}
/** Choice widgets built from divs (Google Forms, Material, many React kits) rather than native controls. */
function ariaKind(el: Control): 'radiogroup' | 'listbox' | undefined {
  if (isInput(el) || isSelect(el) || isTextArea(el)) return undefined;
  const role = el.getAttribute('role');
  return role === 'radiogroup' || role === 'listbox' ? role : undefined;
}
function ariaItems(el: Control): HTMLElement[] {
  const kind = ariaKind(el);
  if (!kind) return [];
  const role = kind === 'radiogroup' ? 'radio' : 'option';
  const root = el.getRootNode() as Document | ShadowRoot;
  // Dropdown options are often rendered in a popup the listbox points to.
  const owned = `${el.getAttribute('aria-owns') ?? ''} ${el.getAttribute('aria-controls') ?? ''}`
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => root.getElementById(id))
    .filter((node): node is HTMLElement => !!node);
  const items = [el, ...owned].flatMap((scope) => [
    ...scope.querySelectorAll<HTMLElement>(`[role="${role}"]`),
  ]);
  return [...new Set(items)].filter((item) => item.getAttribute('aria-disabled') !== 'true');
}
const itemValue = (item: HTMLElement) =>
  text(item.getAttribute('data-value') ?? (item.getAttribute('aria-label') || item.textContent), 500);
const itemLabel = (item: HTMLElement) =>
  text(item.getAttribute('aria-label') || item.textContent) || itemValue(item);
const itemChosen = (item: HTMLElement) =>
  item.getAttribute('aria-checked') === 'true' || item.getAttribute('aria-selected') === 'true';
/** Press an element the way a pointer would; div widgets often listen for mousedown/mouseup, not click. */
function activate(node: HTMLElement) {
  const view = node.ownerDocument.defaultView!;
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup'])
    node.dispatchEvent(
      new (type.startsWith('pointer') ? view.PointerEvent : view.MouseEvent)(type, {
        bubbles: true,
        composed: true,
        cancelable: true,
      }),
    );
  node.click();
}
function visible(el: HTMLElement): boolean {
  if (!el.isConnected || !el.getClientRects().length || el.closest('[hidden],[inert],[aria-hidden="true"]'))
    return false;
  const bounds = el.getBoundingClientRect();
  if (bounds.width < 2 || bounds.height < 2) return false;
  let current: Element | null = el;
  while (current) {
    const style = current.ownerDocument.defaultView?.getComputedStyle(current);
    if (
      style?.display === 'none' ||
      style?.visibility === 'hidden' ||
      style?.visibility === 'collapse' ||
      style?.opacity === '0' ||
      style?.clipPath === 'inset(50%)'
    )
      return false;
    const root = current.getRootNode();
    current = current.parentElement ?? ('host' in root ? (root as ShadowRoot).host : null);
  }
  return true;
}
const notTyped = [
  'checkbox',
  'radio',
  'file',
  'hidden',
  'submit',
  'button',
  'reset',
  'image',
  'range',
  'color',
];
/** A box the user types an answer into, as opposed to a dropdown, toggle or button. */
function typed(el: Element): boolean {
  if (
    el.tagName === 'TEXTAREA' ||
    el.getAttribute('role') === 'textbox' ||
    (el as HTMLElement).isContentEditable
  )
    return true;
  return el.tagName === 'INPUT' && !notTyped.includes((el as HTMLInputElement).type);
}
/**
 * A label sitting near the control in its own wrapper, for pages whose `for` points at the wrong
 * id (repeated cards often render `for="companyName"` beside `id="companyName_0"`) or is missing
 * (Zoho Recruit nests the input several custom elements below a bare `<label>`). A row may also
 * hold side controls such as a salutation or dial-code dropdown: the label still belongs to the
 * one text box, but never to either of two text boxes.
 */
function nearbyLabel(el: Control): string {
  const root = el.getRootNode() as Document | ShadowRoot;
  let container = el.parentElement;
  for (let depth = 0; container && depth < 12; depth++, container = container.parentElement) {
    if (container === el.ownerDocument.body) return '';
    const others = Array.from(container.querySelectorAll(selector)).filter(
      (other) =>
        other !== el &&
        !other.contains(el) &&
        !el.contains(other) &&
        !(other.tagName === 'INPUT' && (other as HTMLInputElement).type === 'hidden') &&
        // A closed dropdown's own search box is not a rival text box.
        (typeof other.getClientRects !== 'function' || other.getClientRects().length > 0),
    );
    if (others.length && (!typed(el) || others.some(typed))) return '';
    for (const label of Array.from(container.querySelectorAll('label'))) {
      // A label wrapping another control (an "I agree" checkbox) is that control's.
      if (label.contains(el) || others.some((other) => label.contains(other))) continue;
      const target = label.htmlFor && root.getElementById(label.htmlFor);
      if (target && target !== el) continue;
      const value = text(spaced(label));
      // Skip add-on marks such as "@" or "+91" boxes that sit beside the input.
      if (/\p{L}/u.test(value)) return value;
    }
  }
  return '';
}
/** Index of the repeated card a control belongs to, read from `jobs[1].title`, `jobs.1.title` or `title_1`. */
function repeatIndex(el: Control): number | undefined {
  const name = el.getAttribute('name') ?? '';
  const found =
    /\[(\d{1,2})\]/.exec(name) ??
    /\.(\d{1,2})\./.exec(name) ??
    /^(?!(?:field|input|question|answer|entry|item|q)[_-])[A-Za-z]{4,}[_-](\d{1,2})$/i.exec(el.id);
  return found ? Number(found[1]) : undefined;
}
/**
 * Text inputs driven by a date picker: often readonly (typing is blocked, the picker writes the
 * value) and, for end dates, disabled until the start date is set. Both are filled like typed text;
 * a field still disabled when its turn comes is skipped.
 */
function datePicker(el: Control): boolean {
  return (
    isInput(el) &&
    el.type === 'text' &&
    /date|joining|relieving|completion/i.test(`${el.name} ${el.id} ${el.className}`)
  );
}
export function fieldLabel(el: Control): string {
  const aria = el.getAttribute('aria-label');
  const root = el.getRootNode() as Document | ShadowRoot;
  const labelled = text(
    el
      .getAttribute('aria-labelledby')
      ?.split(/\s+/)
      .map((id) => spaced(root.getElementById(id)))
      .join(' '),
  );
  const labels =
    isInput(el) || isSelect(el) || isTextArea(el)
      ? Array.from(el.labels ?? [])
          .map((label) => spaced(label))
          .join(' ')
      : '';
  // aria-labelledby wins over aria-label, as in the accessible-name algorithm: Microsoft Forms
  // puts the widget type ("Single line text") in aria-label and the question in aria-labelledby.
  return text(
    labelled ||
      aria ||
      labels ||
      spaced(el.closest('label')) ||
      nearbyLabel(el) ||
      el.getAttribute('placeholder') ||
      el.getAttribute('name') ||
      el.id,
  );
}
function contextFor(el: Control): string {
  const fieldset = el.closest('fieldset');
  const region = el.closest('section, article, [role="group"], form');
  const heading = region?.querySelector('h1,h2,h3,h4,[role="heading"]');
  const described = el
    .getAttribute('aria-describedby')
    ?.split(/\s+/)
    .map((id) => (el.getRootNode() as Document | ShadowRoot).getElementById(id)?.textContent)
    .join(' ');
  return text(
    [
      spaced(fieldset?.querySelector('legend')),
      spaced(heading),
      region?.getAttribute('aria-label'),
      described,
      el.ownerDocument.title,
    ]
      .filter(Boolean)
      .join(' | '),
    600,
  );
}
function readControl(el: Control, group: HTMLInputElement[]): string {
  if (ariaKind(el)) {
    const chosen = ariaItems(el).find(itemChosen);
    return chosen ? itemValue(chosen) : '';
  }
  if (group.length) return group.find((radio) => radio.checked)?.value ?? '';
  if (isInput(el) && el.type === 'checkbox') return String(el.checked);
  if (isInput(el) || isSelect(el) || isTextArea(el)) return el.value;
  return el.textContent ?? '';
}
function setNative(el: Control, property: 'value' | 'checked', value: string | boolean): void {
  let proto = Object.getPrototypeOf(el);
  while (proto) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, property);
    if (descriptor?.set) {
      descriptor.set.call(el, value);
      return;
    }
    proto = Object.getPrototypeOf(proto);
  }
  throw new Error('Unsupported native control');
}
function dispatch(el: Control) {
  const EventClass = el.ownerDocument.defaultView!.Event;
  el.dispatchEvent(new EventClass('input', { bubbles: true, composed: true }));
  el.dispatchEvent(new EventClass('change', { bubbles: true, composed: true }));
}
function writeControl(el: Control, group: HTMLInputElement[], value: string): void {
  const kind = ariaKind(el);
  if (kind) {
    const target = ariaItems(el).find((item) => itemValue(item) === value);
    if (!target) throw new Error('Option not found');
    if (itemChosen(target)) return;
    if (kind === 'listbox') activate(el);
    activate(target);
    return;
  }
  if (group.length) {
    const selected = group.find((radio) => radio.value === value);
    if (selected && !selected.checked) selected.click();
    else if (!selected) {
      for (const radio of group) setNative(radio, 'checked', false);
      dispatch(el);
    }
  } else if (isInput(el) && el.type === 'checkbox') {
    if (el.checked !== (value === 'true')) el.click();
  } else if (isInput(el) || isSelect(el) || isTextArea(el)) {
    setNative(el, 'value', value);
    dispatch(el);
  } else if (el.isContentEditable) {
    el.textContent = value;
    dispatch(el);
  } else throw new Error('Custom control requires manual entry');
}
function descriptor(el: Control, id: string, group: HTMLInputElement[]): FieldDescriptor {
  const kind = ariaKind(el);
  const type = kind
    ? kind === 'radiogroup'
      ? 'radio'
      : 'select'
    : isInput(el)
      ? el.type
      : isSelect(el)
        ? 'select'
        : isTextArea(el)
          ? 'textarea'
          : el.isContentEditable
            ? 'contenteditable'
            : 'custom';
  const label = fieldLabel(el);
  const name = el.getAttribute('name') ?? '';
  const autocomplete = el.getAttribute('autocomplete') ?? '';
  const danger =
    /(?:captcha|recaptcha|hcaptcha|otp|one.?time.?code|verification.?code|security.?code|\bcvv\b|\bcvc\b|credit.?card|card.?number|card.?pin|\bpassword\b|\bpin\b)/i.test(
      `${name} ${el.id} ${label} ${autocomplete}`,
    ) || /(?:^|\s)cc-/.test(autocomplete);
  const unsupported =
    danger ||
    [
      'password',
      'hidden',
      'file',
      'submit',
      'button',
      'reset',
      'image',
      'range',
      'color',
      'custom',
      'search',
    ].includes(type) ||
    (type === 'radio' && !group.length && !kind) ||
    (datePicker(el)
      ? el.matches('[aria-disabled="true"]')
      : el.matches(':disabled,[readonly],[aria-disabled="true"]')) ||
    (isSelect(el) && el.multiple) ||
    !visible(el);
  const options = kind
    ? ariaItems(el)
        .map((item) => ({ label: itemLabel(item), value: itemValue(item) }))
        .filter((option) => option.value)
        .slice(0, 250)
    : isSelect(el)
      ? Array.from(el.options)
          .filter((option) => !option.disabled && option.value)
          .slice(0, 250)
          .map((option) => ({ label: text(option.textContent), value: option.value.slice(0, 500) }))
      : group.map((radio) => ({ label: fieldLabel(radio), value: radio.value }));
  const field: FieldDescriptor = {
    id,
    signature: '',
    tag: el.tagName.toLowerCase(),
    type,
    name: text(name),
    htmlId: text(el.id),
    label: group.length
      ? text(spaced(el.closest('fieldset')?.querySelector('legend')) || name || label)
      : label,
    placeholder: text(el.getAttribute('placeholder')),
    autocomplete: text(autocomplete),
    context: contextFor(el),
    required: el.hasAttribute('required') || el.getAttribute('aria-required') === 'true',
    populated: type === 'checkbox' ? readControl(el, group) === 'true' : !!readControl(el, group).trim(),
    pattern: text(el.getAttribute('pattern'), 100),
    maxLength: isInput(el) || isTextArea(el) ? el.maxLength : -1,
    minLength: isInput(el) || isTextArea(el) ? el.minLength : -1,
    min: text(el.getAttribute('min'), 40),
    max: text(el.getAttribute('max'), 40),
    step: text(el.getAttribute('step'), 40),
    options,
    repeat: repeatIndex(el),
    ...(isInput(el) && type === 'file' && !danger && !el.disabled
      ? { accept: text(el.accept, 200), multiple: el.multiple }
      : {}),
    supported: !unsupported,
    reason: unsupported
      ? danger
        ? 'Security-sensitive field'
        : type === 'custom'
          ? 'Custom control — manual entry'
          : type === 'file'
            ? 'File selection requires explicit action'
            : 'Unavailable or unsupported control'
      : undefined,
  };
  field.signature = fieldSignature(field);
  return field;
}
function collect(root: Document | ShadowRoot, controls: Control[], depth = 0) {
  if (depth > 8 || controls.length >= 500) return;
  for (const el of root.querySelectorAll<HTMLElement>(selector)) {
    if (controls.length >= 500) break;
    // Upload boxes are often a styled dropzone over a hidden file input; those inputs are kept.
    const upload = isInput(el) && el.type === 'file' && !el.disabled;
    if ((!visible(el) && !upload) || (isInput(el) && el.type === 'hidden')) continue;
    // A role="radiogroup" wrapping native radios is scanned through the radios themselves.
    if (ariaKind(el) && !ariaItems(el).length) continue;
    controls.push(el);
  }
  for (const el of root.querySelectorAll<HTMLElement>('*')) {
    if (el.shadowRoot) collect(el.shadowRoot, controls, depth + 1);
    if (el.tagName === 'IFRAME' && visible(el)) {
      try {
        const frame = (el as HTMLIFrameElement).contentDocument;
        if (frame && frame.location.origin === location.origin) collect(frame, controls, depth + 1);
      } catch {
        /* restricted iframe */
      }
    }
  }
}
type Section = 'experience' | 'education';
const sectionWords: Record<Section, RegExp> = {
  experience: /experience|employment|employer|work|job|intern|company|organi[sz]ation|designation/i,
  education: /education|academic|qualification|degree|school|college|universit|institut|course/i,
};
/** Visible "+ Add …" controls that open another experience or education card. */
function addButtons(): Array<{ button: HTMLElement; section: Section }> {
  return Array.from(
    document.querySelectorAll<HTMLElement>('button, a, [role="button"], input[type="button"]'),
  ).flatMap((button) => {
    const label = text(
      button.getAttribute('aria-label') ||
        button.textContent ||
        (button instanceof HTMLInputElement ? button.value : ''),
    );
    if (
      label.length > 60 ||
      !/^\+?\s*add\b/i.test(label) ||
      /\b(?:file|attachment|resume|cv|photo|document|skill|cart)s?\b/i.test(label) ||
      button.matches('[type="submit"], :disabled') ||
      !visible(button)
    )
      return [];
    const sections = (Object.keys(sectionWords) as Section[]).filter((section) =>
      sectionWords[section].test(label),
    );
    return sections.length === 1 ? [{ button, section: sections[0]! }] : [];
  });
}
/** Number of cards of a section already on the page, told apart by the index in field names. */
function cardCount(section: Section): number {
  const controls: Control[] = [];
  collect(document, controls);
  return new Set(
    controls
      .filter((control) => sectionWords[section].test(`${control.getAttribute('name') ?? ''} ${control.id}`))
      .map(repeatIndex)
      .filter((index) => index !== undefined),
  ).size;
}
export class FormSession {
  hasForm(): boolean {
    const candidates = document.querySelectorAll<HTMLElement>(
      'input:not([type=hidden]), textarea, select, [contenteditable="true"]',
    );
    let count = 0;
    for (const control of candidates) {
      if (!visible(control)) continue;
      const field = descriptor(control, '', []);
      if (!field.supported || ['checkbox', 'radio', 'search'].includes(field.type)) continue;
      if (++count >= 2) return true;
    }
    return false;
  }
  readonly documentToken = crypto.randomUUID();
  private located = new Map<string, Located>();
  private identities = new WeakMap<Control, string>();
  private originals: Original[] = [];
  private observer?: MutationObserver;
  private timer?: ReturnType<typeof setTimeout>;
  private dirty = false;
  get changed() {
    return this.dirty;
  }
  scan(): { fields: FieldDescriptor[]; documentToken: string } {
    this.located.clear();
    const controls: Control[] = [];
    collect(document, controls);
    const grouped = new Set<Control>();
    for (const control of controls) {
      if (grouped.has(control)) continue;
      const group =
        isInput(control) && control.type === 'radio' && control.name
          ? controls.filter(
              (other): other is HTMLInputElement =>
                isInput(other) &&
                other.type === 'radio' &&
                other.name === control.name &&
                other.form === control.form &&
                other.getRootNode() === control.getRootNode(),
            )
          : [];
      group.forEach((item) => grouped.add(item));
      const id = this.identities.get(control) ?? crypto.randomUUID();
      this.identities.set(control, id);
      const field = descriptor(control, id, group);
      this.located.set(id, { control, group, field });
    }
    this.dirty = false;
    this.observer?.disconnect();
    this.observer = new MutationObserver(() => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.dirty = true;
      }, 150);
    });
    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'hidden', 'aria-hidden', 'readonly', 'type', 'name', 'style'],
    });
    return {
      fields: [...this.located.values()].map((item) => item.field),
      documentToken: this.documentToken,
    };
  }
  private stuck = new WeakSet<HTMLElement>();
  /**
   * Open as many "+ Add experience / education" cards as there are saved records, so a single
   * fill covers every card. Each card is counted by the index in its field names; a button whose
   * click adds no indexed card is not pressed again.
   */
  async expand(records: Partial<Record<Section, number>>): Promise<number> {
    let added = 0;
    for (const section of Object.keys(sectionWords) as Section[]) {
      const wanted = Math.min(records[section] ?? 0, 4);
      for (let have = cardCount(section); have < wanted; have = cardCount(section)) {
        const button = addButtons().find((item) => item.section === section && !this.stuck.has(item.button));
        if (!button) break;
        activate(button.button);
        let wait = 0;
        while (cardCount(section) <= have && wait++ < 12)
          await new Promise((resolve) => setTimeout(resolve, 50));
        if (cardCount(section) <= have) {
          this.stuck.add(button.button);
          break;
        }
        added++;
      }
    }
    return added;
  }
  async fill(
    items: Array<{ fieldId: string; signature: string; value: string; overwrite: boolean }>,
    token: string,
  ): Promise<FillResult[]> {
    if (token !== this.documentToken) throw new Error('The page changed. Scan again.');
    const results: FillResult[] = [];
    const originals: Original[] = [];
    for (const item of items) {
      const found = this.located.get(item.fieldId);
      if (!found) {
        results.push({ fieldId: item.fieldId, ok: false, reason: 'Field was removed' });
        continue;
      }
      const { control, group } = found;
      const current = descriptor(control, item.fieldId, group);
      if (
        !current.supported ||
        current.signature !== item.signature ||
        formatValue(item.value, current, 'value') !== item.value ||
        group.some((radio) => !visible(radio) || radio.disabled) ||
        control.matches(':disabled') ||
        (current.populated && !item.overwrite)
      ) {
        results.push({
          fieldId: item.fieldId,
          ok: false,
          reason: 'Field changed, is unavailable, or already has a value',
        });
        continue;
      }
      const before = readControl(control, group);
      try {
        writeControl(control, group, item.value);
        await new Promise((resolve) => setTimeout(resolve, 40));
        // Div-based widgets may update their state a little later.
        for (
          let wait = 0;
          ariaKind(control) && wait < 8 && readControl(control, group) !== item.value;
          wait++
        )
          await new Promise((resolve) => setTimeout(resolve, 50));
        const after = readControl(control, group);
        if (
          after !== item.value ||
          !control.isConnected ||
          ((isInput(control) || isSelect(control) || isTextArea(control)) && !control.validity.valid)
        ) {
          if (control.isConnected && after !== before) writeControl(control, group, before);
          results.push({ fieldId: item.fieldId, ok: false, reason: 'Website rejected or changed the value' });
        } else {
          originals.push({
            control,
            group,
            before,
            after,
            fieldId: item.fieldId,
            signature: current.signature,
          });
          results.push({ fieldId: item.fieldId, ok: true });
        }
      } catch {
        results.push({ fieldId: item.fieldId, ok: false, reason: 'Unable to fill this control' });
      }
    }
    if (originals.length) this.originals = originals;
    return results;
  }
  private captureOne(located: Located): { field: FieldDescriptor; value: string } | undefined {
    const { field, control, group } = located;
    const current = descriptor(control, field.id, group);
    const label = current.label || current.name || current.placeholder;
    const secret =
      /password|passcode|passphrase|secret|api[ _-]?key|access[ _-]?token|authentication|verification|captcha|cvv|cvc|card[ _-]?number/i.test(
        `${label} ${current.name} ${current.autocomplete}`,
      );
    if (
      !current.supported ||
      current.signature !== field.signature ||
      current.type === 'checkbox' ||
      secret ||
      !label
    )
      return;
    if (group.some((radio) => !visible(radio) || radio.disabled)) return;
    if (
      (isInput(control) || isSelect(control) || isTextArea(control)) &&
      !control.validity.valid &&
      !group.length
    )
      return;
    const raw = readControl(control, group).trim();
    if (!raw || raw.length > 8000) return;
    return { field: current, value: current.options.find((option) => option.value === raw)?.label || raw };
  }
  captureEdited(control: HTMLElement) {
    if (!control.matches(selector)) return;
    let located = [...this.located.values()].find(
      (item) => item.control === control || item.group.includes(control as HTMLInputElement),
    );
    if (!located) {
      this.scan();
      located = [...this.located.values()].find(
        (item) => item.control === control || item.group.includes(control as HTMLInputElement),
      );
    }
    return located && this.captureOne(located);
  }
  /** The div-based choice widget (radio group or listbox) a clicked radio/option belongs to. */
  choiceGroup(target: EventTarget | undefined): HTMLElement | undefined {
    if (!(target instanceof Element)) return;
    const item = target.closest<HTMLElement>('[role="radio"], [role="option"]');
    if (!item) return;
    const direct = item.closest<HTMLElement>(ariaChoice);
    if (direct && ariaItems(direct).includes(item)) return direct;
    for (const { control } of this.located.values())
      if (ariaKind(control) && ariaItems(control).includes(item)) return control;
    return undefined;
  }
  /** Field id of a scanned control (or a radio in a scanned group). */
  idOf(control: HTMLElement): string | undefined {
    for (const [id, item] of this.located)
      if (item.control === control || item.group.includes(control as HTMLInputElement)) return id;
    return undefined;
  }
  read(id: string): string | undefined {
    const found = this.located.get(id);
    if (!found || !found.control.isConnected) return undefined;
    const { control } = found;
    if (isInput(control) && control.type === 'file')
      return Array.from(control.files ?? [], (file) => file.name).join(', ');
    return readControl(control, found.group);
  }
  private attached = new Set<HTMLInputElement>();
  /** Put a stored document into an upload field, as if the user had picked it in the file dialog. */
  attach(id: string, file: { name: string; mime: string; data: string }): FillResult {
    const found = this.located.get(id);
    const input = found?.control;
    if (!input || !isInput(input) || input.type !== 'file' || !input.isConnected || input.disabled)
      return { fieldId: id, ok: false, reason: 'Upload field is gone' };
    try {
      const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], file.name, { type: file.mime, lastModified: Date.now() }));
      input.files = transfer.files;
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } catch {
      return { fieldId: id, ok: false, reason: 'Attach this file on the page' };
    }
    if (input.files?.[0]?.name !== file.name)
      return { fieldId: id, ok: false, reason: 'The site did not accept the file' };
    this.attached.add(input);
    return { fieldId: id, ok: true };
  }
  /** Write a value the user chose in the review panel. */
  setValue(id: string, value: string): FillResult {
    const found = this.located.get(id);
    if (!found || !found.control.isConnected) return { fieldId: id, ok: false, reason: 'Field is gone' };
    const { control, group } = found;
    const current = descriptor(control, id, group);
    if (!current.supported) return { fieldId: id, ok: false, reason: 'Fill this field on the page' };
    try {
      writeControl(control, group, value);
    } catch {
      return { fieldId: id, ok: false, reason: 'Fill this field on the page' };
    }
    const after = readControl(control, group);
    const valid =
      !(isInput(control) || isSelect(control) || isTextArea(control)) || control.validity.valid || !value;
    if (after !== value) return { fieldId: id, ok: false, reason: 'The site changed this value' };
    return valid
      ? { fieldId: id, ok: true }
      : {
          fieldId: id,
          ok: true,
          reason: control instanceof HTMLInputElement ? control.validationMessage : '',
        };
  }
  captureById(id: string) {
    const found = this.located.get(id);
    return found && this.captureOne(found);
  }
  capture(token: string): CapturedAnswer[] {
    if (token !== this.documentToken) throw new Error('The page changed. Scan again.');
    return [...this.located.values()].flatMap((item) => {
      const captured = this.captureOne(item);
      return captured
        ? [
            {
              fieldId: captured.field.id,
              label: captured.field.label || captured.field.name || captured.field.placeholder,
              value: captured.value,
            },
          ]
        : [];
    });
  }
  undo(): FillResult[] {
    const results = this.originals.map(({ control, group, before, after, fieldId, signature }) => {
      const current = descriptor(control, fieldId, group);
      if (!current.supported || current.signature !== signature || readControl(control, group) !== after)
        return { fieldId, ok: false, reason: 'Field changed after autofill' };
      try {
        writeControl(control, group, before);
        return { fieldId, ok: readControl(control, group) === before };
      } catch {
        return { fieldId, ok: false, reason: 'Unable to restore field' };
      }
    });
    this.originals = [];
    for (const input of this.attached) {
      if (!input.isConnected) continue;
      input.value = '';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
    this.attached.clear();
    return results;
  }
  focus(id: string) {
    const control = this.located.get(id)?.control;
    if (control && visible(control)) {
      control.scrollIntoView({ block: 'center' });
      control.focus();
    }
  }
  focusedField(control: HTMLElement): string | undefined {
    if (!control.matches(selector) || !visible(control)) return;
    const id = this.identities.get(control) ?? crypto.randomUUID();
    this.identities.set(control, id);
    const field = descriptor(control, id, []);
    return field.supported ? id : undefined;
  }
  dispose() {
    this.observer?.disconnect();
    clearTimeout(this.timer);
    this.originals = [];
    this.located.clear();
  }
}
