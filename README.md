# IntelliFill

IntelliFill is a private, local-first browser extension that fills long application forms (internships, jobs, college and hackathon forms) from an encrypted vault on your own device.

It reads what a form is asking, matches each field to information in your vault, shows you what it plans to fill, and fills only what you approve. Everything runs on your device: there is no account, no backend and no external AI API.

> **Status:** v0.2.0, in active development. Chrome, Edge and Brave (Manifest V3) are the first targets.

![IntelliFill filling an application form](docs/demo.gif)

## Highlights

- **Encrypted local vault.** Identity, contact, address, education, work experience, links, salary and notice period, reusable answers and custom fields are stored with AES-256-GCM in IndexedDB.
- **Understands the form.** Autocomplete attributes, labels and aliases come first, then fuzzy wording, then a bundled on-device embedding model (`all-MiniLM-L6-v2`, quantized) for questions worded in unusual ways, such as "Which town do you live in right now?".
- **Repeated sections.** On forms with "+ Add experience" or "+ Add education", IntelliFill opens one card per saved record and fills each card with its own record, newest first.
- **Dates and numbers in the site's format.** Dates follow the field's example ("16 June 2014"), and a notice period of "2 weeks" becomes `14` in an "Available to join (in days)" box.
- **Shows its reasoning.** Every filled field in the review panel says where the value came from and why it was chosen.
- **Learns from you.** Anything you type into a form is saved for next time, with a confirmation, and refilled on similar questions on other sites.
- **Documents.** Resumes and other files are stored encrypted and attached to upload fields.
- **You stay in control.** Close matches are shown as one-click suggestions, consent boxes are never ticked for you, the last fill can be undone, and nothing is ever submitted.

## Install the unpacked extension

1. Build it: `npm ci` then `npm run build`. The output is `.output/chrome-mv3`.
2. Open `chrome://extensions`, `edge://extensions`, or `brave://extensions`.
3. Enable Developer mode, choose **Load unpacked** and select `.output/chrome-mv3`.
4. Pin IntelliFill and add your information, or import a profile file (see the next section).
5. Open an application form and click **Autofill form** when the IntelliFill prompt appears. Fix anything in the review panel; what you type is saved for next time.

**Updating:** rebuild, then click the reload icon on the IntelliFill card. Do not remove and re-add the extension. Your vault belongs to this installed copy (its extension ID comes from the folder path), so removing it deletes your saved information. Export a backup in Settings first if you ever need to move it.

Chrome, Edge and Brave are the initial desktop targets. Browser-specific side-panel availability is handled with an extension review tab fallback. See `SECURITY.md` and `ARCHITECTURE.md` for the security model and implementation boundaries.

## Set up your profile from a resume

The fastest start is to give your resume to an AI coding agent (Claude Code, Cursor, Copilot or similar) running in this repository. It writes a profile file, and you import that file once.

1. Create a `.local/` folder in the repository and put your resume in it (PDF, DOCX or text). `.local/` is git-ignored, so nothing in it is committed.
2. Paste the prompt below into your agent. Replace `<RESUME FILE>` with your resume's file name.
3. Read `.local/profile.json` before importing it. Fix anything wrong and fill in what the agent says is missing.
4. In IntelliFill, open the dashboard, then **Personal Vault → Advanced entries → Import**. Choose `.local/profile.json`, review the entries and click **Merge**.

Importing merges instead of duplicating. Details you already saved are kept; a different value is stored next to the old one. Importing the same file twice changes nothing.

The format is shown in full in [`docs/profile.example.json`](docs/profile.example.json), a made-up student profile.

<details>
<summary><strong>Prompt for your AI agent</strong></summary>

```text
You are setting up IntelliFill, a local browser extension that autofills application forms.
Read my resume at .local/<RESUME FILE> and write .local/profile.json in IntelliFill's import format.
Personal data must stay in .local/. Do not edit, create or commit any other file, and do not send my
data to any website or service.

FORMAT
A JSON array of entries. Each entry is:
  { "category": "...", "label": "...", "values": { "<key>": "<string>" },
    "aliases": ["..."] }            // aliases are optional
Every value is a string. Use ONLY these categories and keys; any other key makes the import fail:

personal:   firstName, middleName, lastName, fullName, preferredName, birthDate, nationality,
            residenceCountry, languages
contact:    email, collegeEmail, workEmail, phone
address:    address1, address2, city, state, postalCode, country
education:  institution, degree, specialisation, educationStart, graduationDate, cgpa, gradingScale,
            percentage, academicAchievements, coursework
experience: organisation, jobTitle, employmentType, workLocation, workStart, workEnd,
            responsibilities, achievements, skills, currentEmployment
links:      githubUrl, linkedinUrl, portfolioUrl, personalwebsiteUrl, leetcodeUrl, hackerrankUrl,
            xUrl, researchgateUrl, googlescholarUrl
answers:    summary, shortBio, longBio, careerObjectives, noticePeriod, availability,
            preferredLocations, expectedCompensation, currentCompensation, workAuthorisation,
            answer
custom:     value

RULES
1. Use only facts stated in the resume. Never guess date of birth, gender, marks, CGPA, salary,
   nationality or addresses. Leave them out and list them under "Missing" in your summary.
2. Dates are YYYY-MM-DD. If only a month is given, use the 1st for a start date and the last day of
   the month for an end date, and mention it in your summary.
3. Phone numbers include the country code, e.g. +919876543210. Links are full https:// URLs.
4. One "experience" entry per role, labelled with the organisation name, newest first.
   currentEmployment is "Yes" or "No". Put the role's skills in "skills".
5. One "education" entry per degree or school, labelled with the degree (e.g. "B.Tech", "Class XII").
6. Put summary, shortBio (one line), availability and noticePeriod in ONE "answers" entry labelled
   "Professional summary", and only where the resume supports them.
7. For reusable answers (projects, achievements, hackathons, certifications, leadership, research),
   add one "answers" entry each with the key "answer", a clear label such as "Projects", and 2-4
   aliases with the ways forms ask it, e.g. "describe a project you built".
8. Anything else useful that fits no key (affiliated university, year of study, team size) becomes a
   "custom" entry with the key "value", a label naming the question, and aliases.
9. Never include passport, Aadhaar, PAN, bank, tax or other government ID numbers, or passwords.
10. Check that the file is valid JSON and that every key is in the list above.

When done, reply with a short summary: how many entries per category, any dates you approximated,
and a "Missing" list of details forms often ask for that the resume does not give.
```

</details>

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
- Files are stored encrypted, tagged from their file name, and attached to matching upload fields; the resume you pick on a site is remembered.
- JSON and plain-text resume imports are reviewed and corrected before saving, then merged into the vault without duplicates. JSON import accepts an array of objects with `category`, `label`, `values`, and optional `description`, `aliases`, `tags`, and `sensitivity`; see [`docs/profile.example.json`](docs/profile.example.json).
- The application tracker is manually managed. The extension never submits applications.
- Export a portable backup in Settings. It contains your information and should be kept private.

## Current limitations

- Closed shadow roots, unauthorised cross-origin frames, complex custom widgets, and complex validation patterns require manual entry. Open shadow roots and same-origin accessible frames are scanned.
- Plain-text resume parsing in the dashboard extracts only contact details and professional links. For a full profile, use the AI-agent prompt above.
- IntelliFill does not write new answers to open questions such as "Why do you want to join us?". It offers your closest saved answer instead.
- Semantic ranking scores are heuristic review indicators. Comprehensive real-world calibration and browser/store certification remain release work.
- The vault snapshot is encrypted as one record, so the document library is intended for modest local collections. Each imported document is limited to 8 MB.
- Undo is available in the current document until the next successful fill or page reload; manual changes are preserved.

## Model provenance

The bundled quantized model is `Xenova/all-MiniLM-L6-v2`, revision `751bff37182d3f1213fa05d7196b954e230abad9`, under Apache-2.0. See the bundled model card in `public/models/Xenova/all-MiniLM-L6-v2/README.md`. The ONNX model SHA-256 is `AFDB6F1A0E45B715D0BB9B11772F032C399BABD23BFC31FED1C170AFC848BDB1`.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): execution contexts, data model, autofill flow and delivery phases.
- [SECURITY.md](SECURITY.md): storage, the website trust boundary, local inference and known threats.
