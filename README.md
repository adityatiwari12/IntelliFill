# IntelliFill

IntelliFill (FormPilot working title) is a private, local-first browser extension for reviewing and filling application forms from an encrypted personal knowledge vault.

It reads what a form is asking, matches each field to information in your vault, shows you what it plans to fill, and fills only what you approve. Everything runs on your device: there is no account, no backend and no external AI API.

> **Status:** v0.1.0, in active development. Chrome, Edge and Brave (Manifest V3) are the first targets.

![IntelliFill filling an application form](docs/demo.gif)

## Highlights

- **Encrypted local vault.** Identity, contact, address, education, employment, links, reusable answers and custom fields are stored with AES-256-GCM in IndexedDB.
- **Context-aware matching.** Autocomplete attributes, labels and aliases come first, then fuzzy matching, then a bundled on-device embedding model (`all-MiniLM-L6-v2`) for fields the rules can't place.
- **Review before fill.** Every fill goes through a review step. Sensitive fields and overwriting existing values need explicit confirmation. Forms are never submitted automatically.
- **Learns from you.** Corrections and answers you type into completed forms can be saved as learned mappings, scoped to the site and profile, after you confirm them.
- **Profiles and documents.** Several profiles can share vault entries, and resumes or other files can be stored encrypted for manual attachment.
- **Undo.** The last fill on a page can be undone without touching your manual edits.

## Install the unpacked extension

1. Open `chrome://extensions`, `edge://extensions`, or `brave://extensions` in Chrome, Edge, or Brave.
2. Enable Developer mode.
3. Choose Load unpacked and select `.output/chrome-mv3` in this repository.
4. Pin IntelliFill, add your personal information.
5. Open an application website and click **Autofill form** when the IntelliFill prompt appears. Complete any remaining fields and IntelliFill learns your new answers.

Chrome, Edge and Brave are the initial desktop targets. Browser-specific side-panel availability is handled with an extension review tab fallback. See `SECURITY.md` and `ARCHITECTURE.md` for the security model and implementation boundaries.

## Project structure

| Path | Contents |
| --- | --- |
| `core/` | Types, encryption, vault persistence, profiles, import, DOM extraction, matching, semantic ranking, learning, RPC |
| `entrypoints/` | Background service worker, form agent content script, semantic worker, and the popup, side panel, dashboard, review and demo pages |
| `ui/` | React UI for those pages and shared components |
| `public/` | Icons and the bundled embedding model (WASM runtime is copied in at build time) |
| `scripts/` | Asset preparation, icon generation and a Chrome smoke test |
| `tests/` | Vitest unit tests, Playwright end-to-end tests and HTML form fixtures |

Built with WXT, React, TypeScript, Tailwind, Radix, Zustand, Dexie, Web Crypto, Fuse.js, Transformers.js and ONNX Runtime Web.

## Development

Use Node.js 24 and npm 11 or a compatible modern Node release.

```sh
npm ci
npm run dev
npm run typecheck
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The build includes the model and WASM assets. `npm ci` requires network access for dependencies, but the installed extension uses packaged resources and no external inference API. The reproducible build output is `.output/chrome-mv3`. The Playwright suite uses an isolated browser profile and a local original fixture with a test-only localhost host permission. Set `INTELLIFILL_BROWSER_PATH` to test a compatible installed Chromium executable.

## Usage

- Vault entries support structured identity, contact, address, education, employment, links, reusable answers, masked card references, and custom values.
- Profiles reference shared entries and preferred documents.
- Review is available from the popup and the side panel. A focused-field icon opens a scoped review surface on authorised websites.
- Files are stored encrypted and can be tagged and downloaded for manual attachment.
- JSON and plain-text resume imports are reviewed and corrected before saving. JSON import accepts an array of objects with `category`, `label`, `values`, and optional `description`, `aliases`, `tags`, and `sensitivity`.
- The application tracker is manually managed. The extension never submits applications.
- Export a portable backup in Settings. It contains your information and should be kept private.

## Current limitations

- Closed shadow roots, unauthorised cross-origin frames, complex custom widgets, and complex validation patterns require manual entry. Open shadow roots and same-origin accessible frames are scanned.
- File attachments use the browser's manual file picker. Plain-text resume parsing extracts supported contact details and professional links. PDF and DOCX files may be stored as documents.
- Semantic ranking scores are heuristic review indicators. Comprehensive real-world calibration and browser/store certification remain release work.
- The vault snapshot is encrypted as one record, so the document library is intended for modest local collections. Each imported document is limited to 8 MB.
- Undo is available in the current document until the next successful fill or page reload; manual changes are preserved.

## Model provenance

The bundled quantized model is `Xenova/all-MiniLM-L6-v2`, revision `751bff37182d3f1213fa05d7196b954e230abad9`, under Apache-2.0. See the bundled model card in `public/models/Xenova/all-MiniLM-L6-v2/README.md`. The ONNX model SHA-256 is `AFDB6F1A0E45B715D0BB9B11772F032C399BABD23BFC31FED1C170AFC848BDB1`.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): execution contexts, data model, autofill flow and delivery phases.
- [SECURITY.md](SECURITY.md): storage, the website trust boundary, local inference and known threats.
