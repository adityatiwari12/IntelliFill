# Architecture

IntelliFill uses WXT, Manifest V3, React, strict TypeScript, Tailwind, Radix, Lucide, Zustand, Dexie, Web Crypto, Fuse.js, Transformers.js, and ONNX Runtime. Its initial desktop browser targets are Chrome, Edge and Brave.

## Execution contexts

| Context | Responsibilities |
| --- | --- |
| `entrypoints/background.ts` | Trusted RPC dispatcher, vault access, permissions, tab-bound scan plans, approved value delivery |
| `entrypoints/form-agent.ts` | Isolated-world DOM agent, focus affordance, extraction, fill verification and in-memory undo |
| `entrypoints/semantic/` | Lazy offscreen document and dedicated local inference worker |
| `entrypoints/dashboard/` | Onboarding, vault, profile and document management, mappings, tracker and settings |
| `entrypoints/popup/`, `sidepanel/`, `review/` | Form scan, candidate selection and explicit fill approval |
| `core/` | Domain schemas, encryption, persistence, profile resolution, matching, transformations and DOM operations |

## Data model

The IndexedDB `intellifill-vault` database stores an authenticated encrypted versioned snapshot. A row includes a random salt, PBKDF2 iteration count, IV, ciphertext, schema version and revision. The snapshot contains `VaultEntry`, `Profile`, `VaultDocument`, `LearnedMapping`, `Application`, and `VaultSettings` records. Profiles reference entry/document identifiers. Custom fields use the same candidate representation as built-in fields. The revision prevents stale writes from different extension windows. A versioned AAD string authenticates schema, revision and KDF settings. Public canonical embeddings can be cached separately by model version.

## Autofill flow

1. The background checks that the target website is authorised and vault is unlocked.
2. The isolated agent extracts bounded field descriptors and retains element references with opaque IDs. A scan is tied to the current document token, tab, origin, active profile and vault revision.
3. Rules identify compatible autocomplete attributes, exact labels and aliases, followed by fuzzy matching and contextual/profile preferences. Previously confirmed mappings contribute within the same origin and profile.
4. Local embeddings are evaluated for unresolved fields using descriptions. Actual saved values remain in trusted extension contexts. Semantic candidates require review.
5. The trusted review UI shows values and candidate alternatives, requires sensitive/overwrite confirmation, and lets the user exclude fields.
6. The background resolves approved entry IDs again and sends only approved field values to the target agent.
7. The agent verifies each target before using native setters and input/change events, checks acceptance, and records original values for undo.

## Delivery phases

1. Foundation – WXT, encrypted vault, profile onboarding, shared UI and browser build.
2. Functional autofill – contextual extraction, deterministic/fuzzy rules, transformation, review and undo.
3. Advanced intelligence – local model packaging, semantic ranking and explicit learned corrections.
4. Advanced experience – dashboard, side panel, focused-field review, documents, answers, tracker and command palette.
5. Verification – unit/browser tests, audit, build packaging and compatibility notes. Further real-world fixture expansion, calibration, accessibility and performance measurement are required before a public production release.
