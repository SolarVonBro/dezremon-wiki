# Project Rules

## Versioning & Changelog (Mandatory)

- Every set of user-facing or functional changes in this repository MUST bump the project version following Semantic Versioning (`MAJOR.MINOR.PATCH`):
  - **MAJOR** (`X.0.0`): large architectural / milestone releases or breaking changes.
  - **MINOR** (`x.Y.0`): new features, sections, tools, or significant UX capabilities.
  - **PATCH** (`x.y.Z`): bug fixes, small UI tweaks, copy updates, or minor polish.
- Keep `package.json` (`"version"`) and `src/data/changelog.ts` (`RELEASES[0].version`) strictly in sync.
- Add a new entry at the top of `RELEASES` in `src/data/changelog.ts` with:
  - the exact date (`YYYY-MM-DD`), `kind` (`'major' | 'minor' | 'patch'`), and a clear Russian `title`;
  - **`short`** (compact changelog / short news drafts): **ultra-brief** Russian bullet points — **1–2 items for patches**, **2–3 items for minor/major** (at most 4 only for huge releases). Each bullet must be a single telegraphic phrase (**~3–8 words, ≤ 70 characters**) with only the main user-facing takeaway — no technical/implementation details (CSS, field names, APIs, code), no parenthetical explanations, and no multi-clause sentences;
  - **`long`** (expanded changelog / detailed news drafts): detailed Russian bullet points describing **what exactly was changed** (mechanics, UI/UX details, fixes, and relevant technical context).
- If a change introduces any new Firestore collections or fields, keep `firestore.rules`, `firestore.indexes.json`, `src/data/usage.ts` (storage meter), and `docs/SCHEMA.md` in sync.

## Backups, Export & Restore Parity (Mandatory)

- Whenever any new feature introduces or modifies persisted data (new Firestore collections, subcollections, fields with special types, chunked/binary storage, or Firebase Auth metadata), you MUST ensure it is fully backed up, exported, and restorable:
  - **In-app world backup & restore** (`src/data/backup/format.ts`, `src/data/backup.ts`): keep `WORLD_COLLECTIONS`, `MASTER_ONLY_COLLECTIONS`, `ADMIN_ONLY_COLLECTIONS`, and `NON_CONTENT_COLLECTIONS` in sync for any new subcollection under `worlds/{wid}`, and ensure ZIP export / `restoreWorld` handle it without data loss.
  - **Full-service backup & restore** (`backup-runner/backup.mjs`, `backup-runner/restore.mjs`, `backup-runner/zip-backup.mjs`): verify that all new top-level collections, nested subcollections (`worlds/*`, `users/*`, `campaigns/*`, `rooms/*`, `serviceSecrets`, etc.), and chunked binary collections (`*Chunks`) are both exported by `backup.mjs` and faithfully reconstructed by `restore.mjs`.
  - **Tests** (`tests/backup.test.mjs`): add or extend round-trip tests (`runBackup` → ZIP → `runRestore`) whenever backup/restore coverage changes.
  - **Auto-backup repository (`SolarVonBro/dezremon-wiki-backup`)**: whenever files in `backup-runner/` (scripts, `package.json`, or `workflow.yml`) change, keep the private backup repository in sync (update it directly when authorized, or explicitly remind the user to copy the updated files).

## Automatic Commit & Deploy

- After completing code changes in this repository and verifying `npm run build` (and relevant tests), automatically commit the changes with a concise commit message and push to `origin main` to trigger deployment to GitHub Pages (`.github/workflows/pages.yml`), unless the user explicitly asks not to commit or deploy.
- If `firestore.rules` or `firestore.indexes.json` were modified, also run `npm run deploy:rules` (and report clearly if deployment requires re-authentication).
