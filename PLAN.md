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

## Follow-up 01 (docs/followup-prompt-01, one commit per feature)

| Feature | Scope | Status |
|---|---|---|
| A Change notice | live review step (SSE → read-only re-check, "اتغيّرت دلوقتي"), submit snapshot, `changes` in the response, change screen | done |
| B Rejections at receipt | good/rejected per line with reason + photos, `production_rejections`, READY→IN_PROGRESS rework (receipt service only), notifications, factory/BM/sales history, CEO "جودة المصنع" | planned |
| C Customer returns | `customer_returns(+items)`, CUSTOMER_RETURN movement, DELIVERED→IN_STOCK/DAMAGED (return service only), decision REPLACEMENT/NO_REPLACEMENT, "سكّن من المخزون" on the shortage card, CEO "المرتجعات", factory defect list | planned |
| D Docs & demo | CLAUDE.md rules, README per role, plan addendum, demo seed, PROGRESS/DECISIONS | planned |

Migrations stay additive: new enums/values (`ALTER TYPE … ADD VALUE`), new columns with defaults,
new tables with the no-delete/no-truncate triggers; the PDF-only CHECK on attachments is
replaced by a per-kind CHECK.

## Owner follow-ups (not code)
- Create the off-site bucket and the age key pair, then set the BACKUP_* variables.
- Railway setup per README; nothing has been created on Railway yet.
