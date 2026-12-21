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
});
