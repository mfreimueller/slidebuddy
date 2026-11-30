# Tasks: agent access to decks

Spec: `docs/spec-agent-access.md`. Implementers: Sonnet subagents, one task each. The coordinator reviews the diff
and reruns the checks before committing.
Order: 1 → 2 → then 3 and 4 in parallel → 5 → 6. Deploy 1-3 together; create the first token only after that.

## 1. Deck history (backend) — spec §3.1, §3.2, §3.4
- Files: `backend/src/db/migrations/0011_*.ts` + `index.ts` (also creates `agent_tokens`, §2.1),
  `lib/decks/store.ts`, `routes/decks.ts`, `lib/api_types.ts`, `docs/api-contract.md`, tests.
- Store methods take `via: 'teacher' | 'agent'`; routes pass `'teacher'` for now.
- Accept: acceptance 2 (store level) and 3; each writing path tested with the §3.2 rule (agent over teacher, teacher
  over agent, teacher over teacher, import, rename, restore); pruning at 50; restore re-adds a removed image;
  restore with a stale revision is 409; restore of a version of another deck is 404; migration test passes.
- Verify (in `backend/`, local MariaDB running): `npm run lint && npm test && npm run build`

## 2. Agent tokens and strict agent saves (backend) — spec §2, §3.3
- Files: new `middleware/deck_auth.ts`, `lib/agent_tokens.ts`, `scripts/agent_token.ts`, `package.json`,
  `routes/decks.ts`, `docs/api-contract.md`, `docs/deployment.md`, tests.
- Accept: acceptance 1 and 4; route enumeration test; the raw token is neither stored nor logged; 409 before 422.
- Verify: as task 1.

## 3. History in the teacher app — spec §3.5
- Files: `teacher/src/lib/types.ts`, deck list components, `ConflictDialog.svelte`, i18n `de.ts`/`en.ts`, new dialog, tests.
- Accept: agent marker in list and conflict dialog; view and restore work; keyboard and focus handling as in the
  existing dialogs; no untranslated text.
- Verify (in `teacher/`): the check, test and build scripts of its `package.json`; run it in a browser.

## 4. CLI — spec §4
- Files: `cli/**`, `.gitignore`, `README.md`.
- Accept: every row of §4.3 tested against a fake HTTP server, including path traversal, https rule, changed image,
  suffixed upload, retry after a failed PUT, merge with and without conflict, `--allow-shift`; a live run against
  the local backend.
- Verify: `cd cli && npm test`

## 5. Skill — spec §5
- Files: `.claude/skills/manage-decks/SKILL.md`, pointer in `create-deck-exercises/SKILL.md`.
- Accept: an agent given only the skill creates a deck with an exercise, edits another one and pushes both, locally.

## 6. Review (coordinator)
- Security review of tasks 1, 2 and 4; all of spec §7 end to end locally; spec status set to implemented.
