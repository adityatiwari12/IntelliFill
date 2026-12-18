# Security model

## Storage and unlock

- Persistent personal information, document bytes, profile preferences, learned mappings and application records use AES-256-GCM with a random 96-bit IV for each write. Authenticated metadata binds the ciphertext to the vault schema and revision.
- New vaults use a randomly generated 256-bit key stored in browser-local extension storage, restricted to trusted extension contexts. There is no password or automatic lock in everyday use. Legacy password-protected vaults can be migrated using the previous password once; existing unlock sessions migrate automatically.
- Portable backups contain personal information in readable JSON and must be kept private. Legacy encrypted backups remain importable with their original password.

## Website trust boundary

- The manifest requests HTTP and HTTPS website access for automatic local form detection. The browser controls site access. Detection does not transmit personal vault values to the website. Filling and learning activate when the user invokes IntelliFill.
- The background accepts vault requests only from expected extension page URLs. A page-facing inline request can open a review UI. It has no vault-read capability.
- Scans contain descriptors and populated status. Explicit learning from completed answers requests a preview and a separate user confirmation.
- Approved fills are bound to a scan, tab, origin, document token, active profile, vault revision and field identity. The agent revalidates target visibility, type, signature, existing value and compatibility. Sensitive fields and replacement of existing values require explicit confirmation.
- Password, hidden, disabled, CAPTCHA and security-code fields are excluded. A form is never submitted by the extension. Actual websites can read any data after insertion.
- Undo data remains in the isolated agent's memory and is cleared after undo, document destruction or disposal.

## Local inference

The packaged MiniLM model and ONNX runtime execute in an extension-origin dedicated worker. Remote model loading is disabled. The extension Content Security Policy restricts scripts and connections to its own origin and allows WebAssembly. Model input is bounded descriptive field text, with no saved values. Failure falls back to rules. Public canonical embeddings are cached with a model revision, while website-specific embeddings are transient.

## Threats and limitations

A malicious website can manipulate labels and form behaviour. Users should review field choices and be particularly careful with sensitive information. The extension limits privileged messages and rejects stale or incompatible selections. A hostile browser extension, compromised browser, malware or an attacker with access to an unlocked session can potentially access personal information. Local encrypted storage reduces exposure to remote services and protects the ciphertext against reading without the device key, subject to browser profile and endpoint security.

Document uploads are stored as data. JSON and text import are bounded and reviewed. Complex website validators and unsupported widgets require manual entry. A full independent security review, broader adversarial fixture coverage and dependency review are necessary before public distribution.
