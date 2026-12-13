# Plan

Phases from the build spec (Section 13), in order. All are done; see PROGRESS.md.

| Phase | Scope | Status |
|---|---|---|
| P1 Scaffold | Next 16, TS, Tailwind 4, RTL components, Prisma 7, compose, CI, Tajawal + logo, /api/health | done |
| P2 Schema | migrations, no-delete + append-only triggers, views, seeds, migration linter | done |
| P3 Auth & permissions | in-house sessions (argon2), login rate limit, role matrix, server scoping | done |
| P4 Catalog & stock | categories, piece types, finishes, models, variants; units, movements, opening balance, labels | done |
| P5 Contracts & holds | W1–W3: contract wizard, holds, shortages, approval inbox, expiry, cancellations | done |
| P6 Production | W4–W7: requests with PDF, factory board, receipt to the same contract, display → transfer | done |
| P7 Freed stock & delivery | W8 offers, W9 scan-to-deliver | done |
| P8 Transfers & counts | scan transfers, blind counts, variance approval | done |
| P9 Realtime & notifications | LISTEN/NOTIFY → SSE, bell, inbox counts, housekeeping job | done |
| P10 CEO & reports | dashboard, reports, audit viewer, full Excel export, v1 read API | done |
| P11 Durability | D1–D10: backup job, restore test, integrity, alerts, restore tool, RESTORE.md | done |
| P12 Design QA | mobile + desktop screenshots of every role page, a11y fixes, docs, final grep | done |

## Owner follow-ups (not code)
- Real names for the warehouse and factory (defaults: المخزن الرئيسي، المصنع).
- Create the off-site bucket and the age key pair, then set the BACKUP_* variables.
- Railway setup per README; nothing has been created on Railway yet.
