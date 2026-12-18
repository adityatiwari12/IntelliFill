# IntelliFill

IntelliFill is a local-first, intelligent browser autofill extension designed to simplify repetitive applications, registrations, and online forms. It aims to understand the context of form fields and match them with information from a personal knowledge vault.

## Project status

IntelliFill is currently in active development. The initial release is planned for Chrome and Microsoft Edge.

## Planned capabilities

- Encrypted local storage for personal information and reusable profiles.
- Context-aware field detection and matching.
- Autofill suggestions with confidence scoring and user confirmation.
- Local learning from user corrections.
- Support for custom fields and application-specific information.

## Privacy principles

- Local-first processing without required accounts, backend services, or external AI inference APIs.
- Encrypted storage of sensitive data.
- User control over autofill actions, including overwriting existing values.
- Forms are never submitted automatically.

## Technology stack

- WXT and Manifest V3
- React, TypeScript, and Tailwind CSS
- IndexedDB with Dexie.js
- Web Crypto API
- Zustand and Fuse.js
- Vitest and Playwright
