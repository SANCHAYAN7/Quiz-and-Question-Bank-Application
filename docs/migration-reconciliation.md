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
