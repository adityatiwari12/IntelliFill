import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { fieldLabel } from '../core/dom';

// core/dom reads NodeFilter as a global, as it is in the browser.
globalThis.NodeFilter ??= { SHOW_TEXT: 4 } as typeof NodeFilter;

describe('fieldLabel', () => {
  it('prefers aria-labelledby over aria-label, as ARIA does (Microsoft Forms)', () => {
    // Microsoft Forms gives every text box aria-label="Single line text" (the widget type)
    // and points aria-labelledby at the question title.
    const { document } = parseHTML(`<!doctype html><html><body>
      <div><span id="QuestionId_r1"><span>4.</span> <span>Current City</span></span>
      <span id="QuestionInfo_r1"></span>
      <input type="text" aria-label="Single line text" aria-labelledby="QuestionId_r1 QuestionInfo_r1"
        placeholder="Enter your answer" /></div>
      <div><span id="QuestionId_r2"><span>6.</span> <span>Linkedin URL</span></span>
      <input type="text" aria-label="Single line text" aria-labelledby="QuestionId_r2" /></div>
    </body></html>`);
    const [city, linkedin] = Array.from(document.querySelectorAll('input')) as HTMLInputElement[];
    expect(fieldLabel(city!)).toBe('4. Current City');
    expect(fieldLabel(linkedin!)).toBe('6. Linkedin URL');
  });

  it('still uses aria-label when nothing is referenced', () => {
    const { document } = parseHTML(`<!doctype html><html><body>
      <input type="text" aria-label="Email address" aria-labelledby="missing" /></body></html>`);
    expect(fieldLabel(document.querySelector('input') as HTMLInputElement)).toBe('Email address');
  });

  it('finds a row label several wrappers up, past a side control (Zoho Recruit)', () => {
    // Zoho Recruit: <label> without `for`, the input nested five or more custom wrappers down,
    // a salutation or dial-code dropdown in the same row, and "@" add-ons labelled as <label>.
    const deep = (inner: string) =>
      `<lyte-input><div class="a"><div class="b"><div class="c">${inner}</div></div></div></lyte-input>`;
    const row = (label: string, field: string) =>
      `<div class="crc-form-row"><label class="crm-from-label"><span><span>${label}</span></span></label>
       <div class="crc-form-field">${field}</div></div>`;
    const { document } = parseHTML(`<!doctype html><html><body><form>
      <section aria-label="Basic Info">
      ${row('First Name', `<div role="combobox" id="salutation"></div>${deep('<input type="text" name="rec-form_1" />')}`)}
      ${row('Mobile', `<div role="combobox" id="dial"><input type="text" id="dial-search" /></div>${deep('<input type="text" name="rec-form_2" />')}`)}
      ${row('City', `<div role="combobox">${deep(deep('<input type="text" id="inputId" />'))}</div>`)}
      ${row('X (formerly Twitter)', `<div><label>@</label>${deep('<input type="text" name="rec-form_3" />')}</div>`)}
      ${row('CAPTCHA *', deep('<input type="text" placeholder="Type below image text" />'))}
      ${row('Two boxes', `${deep('<input type="text" name="left" />')}${deep('<input type="text" name="right" />')}`)}
      </section></form></body></html>`);
    // The dial-code dropdown is closed: its search box takes no space on the page.
    const search = document.querySelector('#dial-search') as HTMLInputElement;
    search.getClientRects = () => [] as unknown as DOMRectList;
    const label = (selector: string) => fieldLabel(document.querySelector(selector) as HTMLInputElement);
    expect(label('[name="rec-form_1"]')).toBe('First Name');
    expect(label('[name="rec-form_2"]')).toBe('Mobile');
    expect(label('#inputId')).toBe('City');
    expect(label('[name="rec-form_3"]')).toBe('X (formerly Twitter)');
    expect(label('[placeholder="Type below image text"]')).toBe('CAPTCHA *');
    // Two text boxes under one label: the label is not given to either.
    expect(label('[name="left"]')).toBe('left');
  });
});
