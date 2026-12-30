# Supabase migration reconciliation preflight

Related: #26 and #30. This is a read-only diagnostic, not a migration or a production deployment. Do not commit snapshot output, credentials, historical SQL or student data to this public repository.

## Compare version inventories

In the Supabase SQL editor for the intended project, run:

```sql
SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;
```

Save the result privately as a JSON array of objects with string `version` fields. Then run from a checked-out revision:

```sh
node scripts/check-migration-versions.mjs supabase/migrations /private/path/remote-versions.json
```

Exit 0 means the version inventories match; 1 means the inventories differ (including pending local files); 2 means the input was invalid. A matching inventory does **not** mean migration bodies or the actual schemas match.

## Compare application schemas without publishing definitions

Run `scripts/quiznexa_schema_fingerprint.sql` in the production SQL editor (read-only) and in a disposable local Supabase instance rebuilt from the reviewed migration history. Save each result privately as a JSON array. Use the same PostgreSQL major version and search path in both contexts. Do not export table rows. Compare:

```sh
node scripts/compare-schema-fingerprints.mjs /private/path/reference.json /private/path/candidate.json
node --test tests/schema_fingerprint.test.mjs
```

The query hashes catalog entries for public relations, columns, constraints, indexes, sequences, routines, RLS policies, relevant triggers, grants and extensions. It does not read table rows, sequence current values, or emit routine bodies, policy SQL or literal values. It is a conservative drift detector, not a proof of equivalence. It does not cover every object type (e.g. custom types, role memberships, default ACLs, partition bounds, publications or storage bucket configuration) and does not verify Edge Function versions, Auth configuration, data backfills or runtime behavior. Review these separately. Platform/version-dependent definitions may also create legitimate mismatches.

## Safe release sequence

1. Restore exact historical migrations privately; inspect for student data, credentials, DML and personal identity literals before moving any SQL into source control.
2. Reconstruct the missing initial schema and review the existing consolidated migration files. Never create fake or empty migrations to satisfy an ID check.
3. Replay the reviewed chain in an isolated local Supabase stack (for example on a disposable GitHub Actions runner using only sanitized, reviewed SQL; never supply production credentials).
4. Compare fingerprints, explicitly review uncovered schema/configuration, and test student start/resume/submit, teacher scheduling/grading and negative authorization cases using synthetic data.
5. Review a separately approved reconciliation plan, including backups and a production dry-run, before any production history repair. Do not force-promote or remove deployment gates. After the actual Supabase check passes, verify that the Vercel public alias points to the intended main commit.

References: [Supabase migration workflows](https://supabase.com/docs/guides/deployment/database-migrations), [Vercel deployment checks](https://vercel.com/docs/deployment-checks).

## Private reconstruction follow-up

The read-only inventory found the full SQL history for all 44 production versions. The historical DDL mentions creation of all 29 existing public application tables. The active 15-file repository chain cannot build a clean database: its first file alters a table never created by the active chain.

The recovered history contains private seed/backfill statements involving question-bank content, student roster/identity records, and an admin credential hash. **Do not publish recovered historical SQL.** Prepare a private rehearsal copy only, first fetching the history into a private directory and saving the version-only JSON inventory outside the repository:

```sh
node scripts/prepare-private-migration-replay.mjs /private/history /private/versions.json /private/rehearsal
node scripts/check-migration-versions.mjs /private/rehearsal /private/versions.json
```

The preparer removes only the four identified sensitive top-level seed/backfill statements, requires the version IDs to match, keeps the rest of the DDL unchanged, requires a new output directory outside the repository, and does not deploy, write to production or publish files. It is **not** a comprehensive privacy sanitizer: review the remaining SQL, literals, comments, credentials and data transformations privately. Do not add the rehearsal output to Git. A rehearsal inventory matched all 44 version IDs; this is not a successful schema replay.

On a machine or private runner with Docker and the supported Supabase CLI installed, use an otherwise empty temporary project directory; copy only the reviewed rehearsal files into its `supabase/migrations` directory. Initialize a local project and confirm the PostgreSQL major version is 17. Run `supabase db start` and `supabase db reset --local --no-seed`; never use `--linked` or a production database URL. From the repository, run the smoke SQL against the disposable local database only, using the local development host and port:

```sh
PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -X -v ON_ERROR_STOP=1 -f tests/migration_replay_smoke.sql
```

Run the schema-fingerprint query against the disposable database, compare with the read-only production fingerprint privately, and continue the user-flow tests in the previous checklist. Do not publish historical SQL, set fake history IDs, run or repair migrations in production, or bypass Vercel checks merely because version inventories match. The active repository migration files are intentionally untouched until a reviewed, equivalent reconstruction can be safely published or synchronized through a private migration source.

## Standalone PostgreSQL rehearsal (no Docker or remote project)

A narrower fallback is available when the official local Supabase stack cannot run. Use **only reviewed, prepared private history**, never an unreviewed SQL export. Obtain a trusted local PostgreSQL 17 distribution with `initdb`, `postgres`, pgcrypto, uuid-ossp and pg_stat_statements. The runner creates a new mode-0700 temporary cluster, uses the standalone backend with no listening socket or database URL, and never connects to hosted Supabase. The separate minimal Auth tables and synthetic JWT functions deliberately model only the application dependencies; they are not GoTrue/Auth or the complete Supabase platform. The fixture mirrors the observed public default grants so the migration revocations can be tested rather than assumed.

```sh
node scripts/rehearse-private-postgres.mjs /local/postgres/bin /private/rehearsal /private/versions.json
```

The runner verifies matching migration versions and the four known seed omission markers, rejects still-present known seed statements, replays the files in order, runs both SQL smoke tests and writes a local fingerprint JSON. It does not print raw SQL or logs; keep the resulting private temporary directory secure and remove it after reviewing the results. It executes the reviewed SQL locally as the disposable database superuser: review every statement first, including external-capability commands and any lingering personal data. Omission markers are not a general sanitizer. See the [PostgreSQL 17 standalone-mode reference](https://www.postgresql.org/docs/17/app-postgres.html#APP-POSTGRES-SINGLE-USER).

The new `tests/migration_scheduled_exam_flow.sql` exercises the actual scheduled-exam RPC under the authenticated role with synthetic college teacher and student accounts. It refuses to run without an explicit replay marker **and empty** Auth/roster/schedules, checks MFA, college scope, wrong/correct code, unavailable early start, identity-check requirement, question loading without answer keys, same-attempt resume, different-attempt denial, monotonic draft revisions, explicit submission, repeat-attempt rejection, cancellation and teacher results. The transaction rolls back. It tests backend decisions with synthetic claims, not real tokens, ID photos or media permissions. In a separate disposable full local Supabase instance only:

```sh
PGOPTIONS='-c quiznexa.replay_fixture=isolated' PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -X -v ON_ERROR_STOP=1 -f tests/migration_scheduled_exam_flow.sql
```

### Verified findings — 22 December 2026

- Read-only production catalog confirmed PostgreSQL **17.12** and 44 applied versions; the public main branch still contains 15 active migration files. No production write or new project was made.
- Replayed the private, reviewed 44-version candidate successfully on PostgreSQL 17.12 (29 application tables). The four seed/backfill statements remained omitted. Existing replay RLS and direct-grant smoke checks passed. The synthetic scheduled-exam flow passed; the same test without the explicit local marker was refused, and fixture rows were rolled back.
- A first minimal fixture without Supabase-shaped default privileges exposed grant differences; with observed public default privileges modeled before replay, **10 of 13** catalog fingerprint categories matched exactly, including schema/relations, 198 columns, 110 constraints, 57 indexes, 5 sequences, RLS policies, triggers and relation/column grants.
- Investigated the remaining three differences read-only. All **32 application routine definitions** and **91 application routine grants** match exactly when the platform-managed `public.rls_auto_enable()` helper is excluded (production has the extra helper and 5 additional grant entries). Production also has the platform `supabase_vault` extension that is not present in the standalone fixture. The actual production catalog includes the enabled `ensure_rls` event trigger; do not remove managed objects to force matching fingerprints.
- These are strong application-schema and RPC results, **not a verified full Supabase replay**. The full Auth/Storage/Realtime configuration, platform-managed RLS event trigger, Vault, Edge Functions, data backfills and production migration-history identity still require a clean, private Supabase-stack rehearsal and review. The public repository must not receive recovered SQL with personal values or credential material.

Next: complete the full private-stack comparison with platform-managed components present, review safe historical data omission/backfill and private migration storage strategy, then review a release procedure including backup/rollback before history reconciliation. Never mark unrelated versions applied, publish private history, bypass a failed deployment check, or promote an unverified build.

## Edge Function deployment parity — 31 December 2026 (IST)

Matching database fingerprints alone is not sufficient: the browser still invokes the legacy exam, CSV import and password reset Edge Functions, and the multi-college account management flows call three more. A read-only inventory of the live deployment revealed six active handlers, but main `c51f11b` tracks only three.

| Function | Production version | Main source | Live JWT verification |
|---|---:|---|---|
| quiz-exams | 39 | Missing | Enabled |
| quiz-csv-import | 10 | Missing | Enabled |
| quiz-password-request | 6 | Missing | Disabled (public reset request) |
| quiz-college-password | 1 | One comment-only difference | Enabled |
| quiz-create-college-student | 2 | Exact byte match | Enabled |
| quiz-invite-teacher | 2 | Exact byte match | Enabled |

The live source of two missing handlers contains a hard-coded individual account identifier. Do not copy that source into this public repository. Recover all deployed source into an authorized private location, review literals and dependencies, preserve the existing role and MFA checks, and plan to make account identifiers private configuration with fail-closed behavior after testing. Do not copy runtime secrets, student data, credentials, or provider keys. Do not publish raw source downloads. The reset function intentionally accepts unauthenticated requests with server-side identity validation and rate limiting; do not change its JWT policy casually or apply that policy to authenticated endpoints.

### Repeatable read-only check

Create a private inventory of the six active functions using the official [Edge Function download tooling](https://supabase.com/docs/reference/cli/introduction#supabase-functions-download) or the authorized management API. Record the deployed `verify_jwt` value with the exact UTF-8 file names and contents. Do not include environment variables or table rows. The input format, illustrated with synthetic data, is:

```json
{"functions":[{"slug":"quiz-exams","verify_jwt":true,"files":[{"name":"index.ts","content":"// synthetic fixture only"}]}]}
```

Keep this inventory outside the repository in a restricted directory. From a reviewed checkout:

```sh
node scripts/check-edge-function-parity.mjs supabase/functions docs/edge-function-manifest.json /private/runtime-functions.json
node --test tests/edge_function_parity.test.mjs
```

Exit 0 means exact source-file parity and the reviewed live JWT flags match; 1 means drift (missing/extra functions, changed/missing/extra files, or JWT mismatch); 2 means invalid inputs or unreadable paths. The checker rejects partial/duplicate snapshots and symlinked source dependencies; its output contains only reviewed manifest slugs and counts. It never executes recovered code, touches the network, publishes source, or changes any configuration. The manifest is **audit policy, not Supabase deployment configuration**. For future changes to entrypoints or JWT policy, review and update the manifest explicitly. This compares downloaded files, not runtime environment, dependency resolution, live authentication behavior or database equivalence.

The actual production inventory failed this check for the three missing handlers and the one byte-level (comment-only) difference; all six expected JWT flags matched. No raw source or private account value is committed. The main and older live alias revisions all contain the three existing same-origin Vercel rewrites. Regression coverage now checks actual frontend proxy mapping and query preservation against those rewrites, but this does not test the live backend. See [Supabase function configuration](https://supabase.com/docs/guides/functions/function-configuration).

### Release gates (in priority order)

1. Establish a private, reviewable source for all six functions and the 44-version migration history. Existing staging has application tables and accounts and must not be reset; no new hosted project is authorized.
2. Rehearse the full managed-platform stack in a fresh disposable local environment, with synthetic Auth/Storage/Vault and Edge configuration only. Require database fingerprint and Edge source/config parity, and negative authorization tests including cross-college reads, teacher MFA, unauthenticated reset rate limiting, scheduled start/resume/submit, grading, and the role-specific proxy paths.
3. Review the private historical DML/backup/rollback strategy. No blind migration history repair or use of production data in rehearsals.
4. Only after the genuine migration/check gate passes, verify main's intended SHA served by every role alias and run synthetic role smoke tests. Main build is READY but the three aliases still serve older commits; do not force promotion. Process #37 (draft recovery), #34 (monitoring), #38 (teacher review), #36 (announcements), and draft #35 only after evaluating their combined changes against then-current main.
