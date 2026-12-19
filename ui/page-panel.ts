import type { AutofillReport, FillResult, ReportRow } from '../core/types';

export interface PanelHooks {
  /** Write a value into the page field. */
  setValue(fieldId: string, value: string): FillResult | Promise<FillResult>;
  /** Current value of the page field. */
  read(fieldId: string): string | undefined;
  focus(fieldId: string): void;
  /** Learn the field's current value. Resolves true when something new was saved. */
  learn(fieldId: string): Promise<boolean>;
  undo(): FillResult[] | Promise<FillResult[]>;
  /** Put a stored document into an upload field. */
  attach(fieldId: string, documentId: string): Promise<FillResult>;
  refill(): Promise<AutofillReport>;
  onClose(): void;
}

const STYLE = `
*{box-sizing:border-box}
.panel{font:13px/1.45 system-ui,sans-serif;color:#f4f4f5;background:#18181b;border:1px solid #3f3f46;border-radius:12px;box-shadow:0 12px 36px #0006;display:flex;flex-direction:column;max-height:calc(100vh - 32px);overflow:hidden}
header{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #27272a}
header strong{font-size:14px}header strong span{color:#a5b4fc}
.summary{flex:1;color:#a1a1aa;font-size:12px}
.list{overflow:auto;padding:4px 14px 10px}
.collapsed .list,.collapsed footer{display:none}
h3{margin:12px 0 4px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#a1a1aa}
.row{padding:8px 0;border-bottom:1px solid #27272a}
.row:last-child{border-bottom:0}
.top{display:flex;align-items:center;gap:6px;margin-bottom:5px}
.label{all:unset;cursor:pointer;flex:1;font-weight:600;color:#e4e4e7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.label:hover{color:#a5b4fc}.label:focus-visible{outline:2px solid #a5b4fc;outline-offset:2px;border-radius:3px}
.req{color:#fca5a5}
.badge{font-size:11px;color:#a1a1aa;white-space:nowrap}
.row.ok .badge{color:#86efac}.row.bad .badge{color:#fca5a5}
input,select,textarea{width:100%;font:inherit;color:#f4f4f5;background:#09090b;border:1px solid #3f3f46;border-radius:7px;padding:6px 8px}
textarea{resize:vertical;min-height:54px}
input:focus,select:focus,textarea:focus{outline:none;border-color:#a5b4fc}
.row.need input,.row.need select,.row.need textarea{border-color:#a16207}
.chips{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}
.chip{all:unset;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;padding:3px 9px;border-radius:999px;background:#27273a;color:#c7d2fe;border:1px solid #3730a3}
.chip:hover{background:#312e81}.chip:focus-visible{outline:2px solid #a5b4fc}
footer{display:flex;gap:6px;padding:10px 14px;border-top:1px solid #27272a}
button.act{font:inherit;cursor:pointer;border:1px solid #3f3f46;border-radius:7px;padding:7px 10px;background:#27272a;color:#f4f4f5}
button.act:hover{background:#3f3f46}
button.primary{margin-left:auto;background:#a5b4fc;color:#18181b;border-color:#a5b4fc;font-weight:650}
button.icon{all:unset;cursor:pointer;padding:2px 7px;color:#a1a1aa;font-size:16px;border-radius:5px}
button.icon:hover{color:#f4f4f5;background:#27272a}
button:disabled{opacity:.6;cursor:wait}
.empty{color:#a1a1aa;padding:12px 0}
.why{margin-top:4px;font-size:11px;color:#a1a1aa;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.why b{font-weight:600;color:#c7d2fe}
.chip.on{background:#3730a3;color:#fff;border-color:#a5b4fc}
.files{font-size:12px;color:#a1a1aa;margin:0}
`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

interface RowView {
  row: ReportRow;
  root: HTMLDivElement;
  control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  badge: HTMLSpanElement;
}

/** On-page review: everything IntelliFill did, editable in place, with one-click suggestions. */
export class ReviewPanel {
  readonly host = el('div');
  private views = new Map<string, RowView>();
  private summary = el('span', { className: 'summary' });
  private list = el('div', { className: 'list' });
  private panel = el('section', { className: 'panel' });

  constructor(
    report: AutofillReport,
    private hooks: PanelHooks,
  ) {
    this.host.dataset.intellifillPanel = 'true';
    this.host.style.cssText =
      'position:fixed;right:16px;top:16px;z-index:2147483647;width:min(380px,calc(100vw - 32px));';
    // Keep the page's own keyboard shortcuts from reacting to typing in the panel.
    for (const type of ['keydown', 'keyup', 'keypress'])
      this.host.addEventListener(type, (event) => event.stopPropagation());
    const root = this.host.attachShadow({ mode: 'closed' });
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-label', 'IntelliFill review');
    const brand = el('strong', {}, 'Intelli', el('span', {}, 'Fill'));
    const collapse = el('button', { className: 'icon', type: 'button', title: 'Minimise', textContent: '–' });
    collapse.setAttribute('aria-label', 'Minimise review');
    collapse.addEventListener('click', () => {
      const collapsed = this.panel.classList.toggle('collapsed');
      collapse.textContent = collapsed ? '+' : '–';
      collapse.title = collapsed ? 'Expand' : 'Minimise';
    });
    const close = el('button', { className: 'icon', type: 'button', title: 'Close', textContent: '×' });
    close.setAttribute('aria-label', 'Close review');
    close.addEventListener('click', () => this.close());
    const undo = el('button', { className: 'act', type: 'button', textContent: 'Undo autofill' });
    undo.addEventListener('click', async () => {
      await this.hooks.undo();
      for (const id of this.views.keys()) this.sync(id);
    });
    const refill = el('button', { className: 'act', type: 'button', textContent: 'Fill new fields' });
    refill.title = 'Scan again, e.g. after moving to the next step of the form';
    refill.addEventListener('click', async () => {
      refill.disabled = true;
      try {
        this.render(await this.hooks.refill());
      } catch (error) {
        this.summary.textContent = (error as Error).message;
      } finally {
        refill.disabled = false;
      }
    });
    const done = el('button', { className: 'act primary', type: 'button', textContent: 'Done' });
    done.addEventListener('click', () => this.close());
    this.panel.append(
      el('header', {}, brand, this.summary, collapse, close),
      this.list,
      el('footer', {}, undo, refill, done),
    );
    root.append(el('style', { textContent: STYLE }), this.panel);
    this.render(report);
  }

  render(report: AutofillReport) {
    this.views.clear();
    this.list.replaceChildren();
    const need = report.rows.filter((row) => row.state !== 'filled');
    const filled = report.rows.filter((row) => row.state === 'filled');
    if (!report.rows.length)
      this.list.append(el('p', { className: 'empty' }, 'No fillable fields found yet.'));
    if (need.length)
      this.list.append(el('h3', {}, `Needs you · ${need.length}`), ...need.map((row) => this.rowView(row)));
    if (filled.length)
      this.list.append(el('h3', {}, `Filled · ${filled.length}`), ...filled.map((row) => this.rowView(row)));
    this.updateSummary();
    this.focusFirst();
  }

  /** Put the cursor in the first field that still needs the user. Call once attached. */
  focusFirst() {
    if (!this.host.isConnected) return;
    const view = [...this.views.values()].find(
      (item) => item.row.type !== 'file' && !(this.hooks.read(item.row.fieldId) ?? '').trim(),
    );
    view?.control.focus({ preventScroll: true });
  }

  private rowView(row: ReportRow): HTMLDivElement {
    const root = el('div', { className: 'row' });
    // Sites often put their own "*" in the label; the panel adds one for required fields.
    const text = row.label.replace(/\s*\*+\s*$/, '') || row.label;
    const label = el('button', { className: 'label', type: 'button', title: 'Show on page' }, text);
    if (row.required) label.append(el('span', { className: 'req' }, ' *'));
    label.addEventListener('click', () => this.hooks.focus(row.fieldId));
    const badge = el('span', { className: 'badge' });
    let control: RowView['control'];
    if (row.type === 'file') return this.uploadView(row, root, label, badge);
    if (row.options.length) {
      control = el('select');
      control.append(el('option', { value: '', textContent: 'Select…' }));
      for (const option of row.options)
        control.append(el('option', { value: option.value, textContent: option.label || option.value }));
    } else if (row.type === 'textarea') {
      control = el('textarea', { rows: 3 });
    } else {
      control = el('input', {
        type: ['email', 'tel', 'url', 'date', 'number'].includes(row.type) ? row.type : 'text',
      });
    }
    control.setAttribute('aria-label', row.label);
    if (!row.options.length && row.suggestions[0] && row.state !== 'filled')
      control.setAttribute('placeholder', 'Pick a suggestion or type');
    else if (!row.options.length && row.state === 'empty')
      control.setAttribute('placeholder', 'Type once, IntelliFill remembers');
    control.addEventListener('change', () => void this.commit(row.fieldId, control.value));
    root.append(el('div', { className: 'top' }, label, badge), control);
    if (row.why) {
      const [source, how] = row.why.split(' — ');
      root.append(
        el('div', { className: 'why', title: row.why }, el('b', {}, source ?? ''), how ? ` — ${how}` : ''),
      );
    }
    if (row.state !== 'filled' && row.suggestions.length) {
      const chips = el('div', { className: 'chips' });
      for (const suggestion of row.suggestions) {
        const shown =
          row.options.find((option) => option.value === suggestion.value)?.label ?? suggestion.value;
        const chip = el('button', { className: 'chip', type: 'button', title: suggestion.source }, shown);
        chip.addEventListener('click', () => {
          control.value = suggestion.value;
          void this.commit(row.fieldId, suggestion.value);
        });
        chips.append(chip);
      }
      root.append(chips);
    }
    this.views.set(row.fieldId, { row, root, control, badge });
    this.sync(row.fieldId);
    return root;
  }

  /** Upload field: shows what is attached, with one chip per stored document that fits. */
  private uploadView(row: ReportRow, root: HTMLDivElement, label: HTMLElement, badge: HTMLSpanElement) {
    const documents = row.documents ?? [];
    const control = el('input', { type: 'text', readOnly: true, tabIndex: -1 });
    control.setAttribute('aria-label', row.label);
    control.setAttribute(
      'placeholder',
      documents.length
        ? documents.length > 1
          ? 'Choose which document to attach'
          : 'Attach your document'
        : 'No saved documents fit — add them in IntelliFill',
    );
    root.append(el('div', { className: 'top' }, label, badge), control);
    if (row.why) root.append(el('div', { className: 'why', title: row.why }, row.why));
    const view: RowView = { row, root, control, badge };
    if (documents.length) {
      const chips = el('div', { className: 'chips' });
      const buttons = documents.map((doc) => {
        const chip = el('button', { className: 'chip', type: 'button', title: doc.detail }, doc.name);
        chip.setAttribute('aria-pressed', String(row.value === doc.name));
        chip.classList.toggle('on', row.value === doc.name);
        chip.addEventListener('click', async () => {
          buttons.forEach((item) => (item.disabled = true));
          this.mark(view, '', 'Attaching…');
          const result = await this.hooks.attach(row.fieldId, doc.id).catch((error: Error): FillResult => ({
            fieldId: row.fieldId,
            ok: false,
            reason: error.message,
          }));
          buttons.forEach((item) => {
            item.disabled = false;
            const on = result.ok && item === chip;
            if (result.ok) {
              item.classList.toggle('on', on);
              item.setAttribute('aria-pressed', String(on));
            }
          });
          if (!result.ok) {
            this.mark(view, 'bad', result.reason ?? 'Attach this file on the page');
            return;
          }
          this.sync(row.fieldId);
          this.mark(view, 'ok', 'Attached');
        });
        return chip;
      });
      chips.append(...buttons);
      root.append(chips);
    }
    this.views.set(row.fieldId, view);
    this.sync(row.fieldId);
    return root;
  }

  private async commit(fieldId: string, value: string) {
    const view = this.views.get(fieldId);
    if (!view) return;
    const result = await this.hooks.setValue(fieldId, value);
    if (!result.ok) {
      this.mark(view, 'bad', result.reason ?? 'Fill this on the page');
      return;
    }
    this.sync(fieldId);
    if (result.reason) {
      this.mark(view, 'bad', result.reason);
      return;
    }
    if (!value.trim()) return;
    this.mark(view, 'ok', 'Filled');
    if (await this.hooks.learn(fieldId)) this.mark(view, 'ok', 'Saved for next time');
  }

  private mark(view: RowView, tone: 'ok' | 'bad' | '', text: string) {
    view.root.classList.remove('ok', 'bad');
    if (tone) view.root.classList.add(tone);
    view.badge.textContent = text;
    this.updateSummary();
  }

  /** Reflect the page field's current value (after edits on the page, undo, etc.). */
  sync(fieldId: string) {
    const view = this.views.get(fieldId);
    if (!view) return;
    const value = this.hooks.read(fieldId);
    if (value === undefined) {
      this.mark(view, 'bad', 'No longer on the page');
      return;
    }
    const focused = (view.root.getRootNode() as Partial<ShadowRoot>).activeElement;
    if (view.control !== focused) view.control.value = value;
    const empty = !value.trim();
    view.root.classList.toggle('need', empty && view.row.required);
    if (empty && view.badge.textContent === 'Filled') this.mark(view, '', '');
    else if (!empty && !view.badge.textContent) this.mark(view, 'ok', 'Filled');
    else this.updateSummary();
  }

  private updateSummary() {
    let filled = 0;
    let missingRequired = 0;
    for (const [id, view] of this.views) {
      const value = this.hooks.read(id) ?? '';
      if (value.trim()) filled++;
      else if (view.row.required) missingRequired++;
    }
    this.summary.textContent =
      `${filled}/${this.views.size} filled` + (missingRequired ? ` · ${missingRequired} required left` : '');
  }

  /** A value typed on the page itself was saved for next time. */
  saved(fieldId: string) {
    const view = this.views.get(fieldId);
    if (view) this.mark(view, 'ok', 'Saved for next time');
  }

  has(fieldId: string) {
    return this.views.has(fieldId);
  }

  close() {
    this.host.remove();
    this.hooks.onClose();
  }
}
