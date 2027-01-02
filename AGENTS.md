# Developer Protocol

**Server:** @cyanheads/nsf-awards-mcp-server
**Version:** 0.1.5
**Framework:** [@cyanheads/mcp-ts-core](https://www.npmjs.com/package/@cyanheads/mcp-ts-core) `^0.13.29`
**Engines:** Bun ≥1.5.0, Node ≥24.0.0
**MCP SDK:** `@modelcontextprotocol/server` ^2.6.0
**Zod:** ^4.6.7
**Visibility:** public
**GitHub Issues:** yes — run `gh issue list` before starting; file what you don't fix
**Releases:** yes — version bump, dated changelog, annotated tag, GitHub Release
**Gate:** `bun run devcheck`
**Ships to:** npm, the MCP Registry, and GHCR, on release

> **Read the framework docs first:** `node_modules/@cyanheads/mcp-ts-core/CLAUDE.md` contains the full API reference — builders, Context, error codes, exports, patterns. This file covers server-specific conventions only.

A read-only server over the US National Science Foundation's award database (`https://api.nsf.gov/services`, keyless). Seven tools, no resources or prompts, one published skill (`skills/nsf-awards-guide/`). `docs/design.md` holds how each tool behaves and why, the measurements behind it, and a decisions log; descriptions, notices, and recovery text live only in `src/`. Read the section for the part you are changing, and update it when the behavior changes.

---

## Core Rules

- **Logic throws, framework catches.** Tool handlers throw on failure and do not catch to hide it. Use `ctx.fail(reason, …)` for a declared reason.
- **Use `ctx.log`** for request-scoped logging. No `console` calls.
- **Nothing a caller sent goes into a log or an error message.** Logs carry award numbers, filter names, counts, and timings, never filter values, row values, request URLs, or response text. The two exceptions are the refusal of a misplaced `NOT`, which quotes the caller's search words to show the fix, and SQL errors from DuckDB.
- **Use `ctx.state`** for tenant-scoped storage. Never access persistence directly.
- **Never fabricate a field.** What NSF leaves blank stays absent, and a figure that cannot be read is absent and named, not zero.
- **Cut noise.** No speculative generality, no guards for states the framework already prevents, no abstraction until a third caller proves it, no option nothing sets.
- **Close the loop on issues.** When implementing work tracked by a GitHub issue, comment on the issue with what landed and close it.

---

## NSF's API

NSF documents only `/v1/awards.json`. The rest of this list was measured, and it is what a change most easily gets wrong. `services/nsf/nsf-client.ts` is the one place that talks to NSF.

- **A space in a keyword means OR.** `AND` binds tighter than `OR`, `NOT` works only as trailing terms that exclude from the whole result, parentheses are ignored, and an unquoted hyphen or slash splits a word into ORed parts. `services/nsf/query-grammar.ts` parses ordinary Boolean meaning and emits an equivalent query, or refuses. Never pass a caller's text through.
- **Many malformed values are ignored without a word.** An ISO date is one: dates go out as `MM/DD/YYYY`. Every filter is checked in `award-filters.ts` before it is sent.
- **The 10,000 wall is silent.** When `offset + rpp` passes 10,000 the answer is HTTP 200 with no awards and `totalCount: 0`. Totals also stop at 10,000, which then means "at least".
- **Errors arrive as HTTP 200**, in `response.serviceNotification[]`.
- **`/v2/refine` never errors.** An unknown parameter makes every count zero. Its parameter names often differ from `/v1`, and its counts are used only when they agree with the search total.
- **Order:** the default sort reorders ties between requests, so pages can repeat or miss rows. `sortKey=awardNumber` is stable and compares text.
- **`Keyword` and `keyword` differ.** The capitalized one reads title and abstract. The lower-case one reads every field, contact details included, and is used only for the fixed termination phrase.
- **Investigator names match by prefix** unless quoted, and a quoted one of several words matches each word alone, so only a single-word name (including internal apostrophes) is quoted, with its deduplicated typed, unaccented, and apostrophe-removed spellings in the same quotes (`"Muñoz Munoz"`, `"O'Brien OBrien"`). Multi-word, hyphenated, and dotted investigator names stay bare as single spellings. `awardee_name` and `performance_site`, which NSF matches as phrases, and `program_officer` (accents and apostrophes as typed; periods ignored by NSF) are always quoted.
- **Accents, apostrophes, and small digits are compared exactly or dropped.** `spellings.ts` rewrites characters before a query is parsed and gives the other spellings that `query-grammar.ts` adds. A new name filter goes through `bareText`, which does the character step.
- **Country codes are FIPS 10-4, not ISO** (`AU` is Austria), and some awards in US territories have a second state code (`GQ` for Guam). `countries.ts`, and `filedStates` and `postalState` in `reference-data.ts`, translate them.
- **Awards from before 1976** (`histAwd`) carry the day NSF loaded them, 2004-04-13, as their award date. That date is dropped.
- **`01/01/1900` means no date**, and any date before 1950 is read as absent.
- **Divisions were renumbered in 2026**, so one field can have an old code and a new one, and former names map to their current successors (`organizations.ts`).
- **Rows are heavy.** An average row is 10 to 13 KB, publications can carry one to hundreds of KB, and there is no compression or field selection.

NSF publishes no rate limit. The client paces itself with two pacers of 3 requests each (interactive and cohort), retries once, and gives a call 50 seconds. For live checks by hand, a few serial requests spaced a second or more apart are enough (a recommendation).

---

## People

- **Contact details never leave the service layer.** The row schema in `award-mapper.ts` declares only the fields that are read, so Zod strips `piEmail`, phones, ZIP codes, addresses, and anything NSF adds. Do not add one. `pi[]` and `coPDPI[]` hold `Name email` in one string, on older awards with a phone number too, and all that follows the name is dropped there.
- **Free text is decoded, then masked.** The row schema decodes entities in every text field but the outcomes report, whose parser does it (`plain-text.ts`). `contact-details.ts` then masks title, abstract, outcomes report, and publication text. A new text field is built on `text`, `line`, `citationText`, or `markedText`, a new free-text output goes through `maskContacts`, and a snippet is cut after masking. A new string filter goes through `bareText` or `hasContacts`, which refuses contact details before any request.
- **An awardee who is a person** (`isPerson`) has no city, and their performance site is returned only when it is a host institution, without city or district. NSF often files a fellow's home as both.
- **`performance_district` never returns or counts people**, since that would list them by where they live. It cannot be sent with a person's name, with `performance_site`, or with `Fellowship Award`.
- **Examples and fixtures** use invented people and `example.edu` or `example.com` addresses. Real award numbers and institution names are fine where the awardee is an organization.

---

## Money

An amount is an **obligation**, money NSF has committed, never money spent.

- `obligated_amount` uses the fiscal-year sum when it is lower than `fundsObligatedAmt` or exceeds it within rounding tolerance ($1 per line plus a float32 allowance on the total and each line). A larger excess or missing lines leave the reported total without a yearly split. Search shows `reported_obligated` when the figures differ. Full records and SQL include it whenever available.
- If the total or a line cannot be read, the award's money is unknown. Search and get omit it; analysis leaves the award out of every figure and lists it in `unreadable_awards`, and fails when more than half are unreadable.
- `fiscal_year` reads two disjoint sets (`fiscal-year-set.ts`). The first includes awards expiring on or after the first day of the year and starting by the end of the seventh fiscal year after it. The second adds awards made on or after that day but dated as expired before it. Choosing by award date alone misses long-running awards. For trends from fiscal 1980 on, `expiration_date_from` can miss the second set and `by_obligation_year` omits money without a yearly split.
- With `fiscal_year` every figure is that year's money, except `unsplit_awards`, which holds the whole-life money of awards NSF doesn't split by year.
- Sums run in integer cents. Outputs are dollars.
- `min_obligated`, `max_obligated`, and the size facets compare NSF's raw figure.

---

## How a cohort is read

`nsf_analyze_funding` totals every award matching its filters, in `services/cohort/`.

1. Count with `rpp=0`, both sets side by side under `fiscal_year`. A set of 10,000 or more is cut into windows of start dates under 9,500 each (`start-windows.ts`), and more than 25,000 is `cohort_too_large`.
2. Read each list's pages under `sortKey=awardNumber`, three at a time, reducing each row to a `CohortRow`.
3. **Time ends a call, not a row count.** The first page asks for 100 rows; later ones are sized by how fast the last arrived, from 10 to 500. No page starts after 40 s.
4. With ranges left unread, return `complete: false` and a `cursor`. **There are no partial totals**: pages run in award-number order, so a partial sum holds some years and misses others.
5. Once every award is read, compute the breakdowns in memory, then stage SQL tables if SQL is on.

Cursors and canvases live in one process. A cursor lasts 30 minutes after its last use, and the cursor store caps the rows it holds.

---

## The SQL switch

SQL is on only when `CANVAS_PROVIDER_TYPE=duckdb` **and** `@duckdb/node-api`, an optional dependency, loads. `config/sql-gate.ts` settles that with a top-level `await` before any tool definition loads; `sql-only.ts` wraps each dataframe tool in `disabledTool()` when it is off.

- Everything but SQL must work with it off, and no description, notice, or error may then name a dataframe tool.
- The framework's default is `none`. Every published configuration sets `duckdb` except `manifest.json`: the `.mcpb` bundle ships without DuckDB.
- A caller's SQL runs through `services/cohort/caller-sql.ts`, which refuses functions that build long values or many rows from a count, wait, or run a string. DuckDB computes those while preparing a statement, where no time limit reaches. Re-check that list when DuckDB is updated.

---

## Patterns

### Tool

One file per tool under `src/mcp-server/tools/definitions/`, registered in the `tools` array of `src/index.ts`.

```ts
export const getAwardsTool = tool('nsf_get_awards', {
  title: 'Get NSF award records',
  description: '…',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({ ids: z.array(z.string()).min(1).max(1_000).describe('…') }),
  output: z.object({ /* every field with .describe() */ }),
  enrichment: {
    notice: z.string().optional().describe('What to know about this result, or to do next.'),
  },
  enrichmentTrailer: { notice: { render: renderNotice } },
  errors: [
    {
      reason: 'nsf_timeout',
      code: JsonRpcErrorCode.Timeout,
      retryable: true,
      thrownBy: 'service',
      when: "NSF did not finish answering inside the call's time budget.",
      recovery: 'Retry with fewer ids. Awards with long publication lists take longest.',
    },
  ],
  async handler({ ids, include }, ctx) {
    const { client } = getNsfServices();
    const call = client.startCall(ctx); // first: it starts the call's time budget
    // …
  },
  format: (result) => [{ type: 'text', text: '…' }],
});
```

- `format()` renders every output field: some clients read `content[]`, others `structuredContent`. One-line upstream text goes through `escapeMarkdownInline`.
- Count inputs use `limitInput` and `clampLimit` (`tools/clamp-limit.ts`): no schema maximum, the cap applied in the handler with a notice, or `limit_too_large` when `NSF_CLAMP_LIMITS=false`.
- Optional inputs treat a blank string as unset (`blankAsUnset`, `optionalText`, `optionalChoice`).
- Search and analysis share one set of filters, `awardFilterShape`. A new filter needs its name on both NSF routes in `toParameters` (`filter-parameters.ts`).

### Server config

```ts
// src/config/server-config.ts
const ServerConfigSchema = z.object({
  clampLimits: z.stringbool().default(true),
  dropsTables: z.stringbool().default(false),
});
const VARIABLES = {
  clampLimits: 'NSF_CLAMP_LIMITS',
  dropsTables: 'NSF_DATAFRAME_DROP_ENABLED',
} satisfies Record<keyof ServerConfig, string>;
```

`getServerConfig()` is called in `setup()`, so an invalid value stops startup naming the variable. Gates that tool definitions read while loading (`dropsTables()`, `usesDuckdb()`) fall back to off instead of throwing there. Env booleans use `z.stringbool()`, never `z.coerce.boolean()`.

### Entry point

`createApp()` sets `name` and `title` to `nsf-awards-mcp-server`, `usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' }` (off unless `MCP_USAGE_REPORTING=true`), `instructions`, `sessionMode: 'stateless'`, and `skills: 'skills'`. `setup()` creates one NSF client and its stores; `teardown()` disposes its pacers.

---

## Context

| Property | Used here for |
|:---------|:--------------|
| `ctx.log` | Request-scoped logging. It also reaches the client, so treat it as client-visible. |
| `ctx.state` | What each SQL table holds, shown by `nsf_dataframe_describe`. |
| `ctx.enrich` | `applied_filters` and `notice`. |
| `ctx.fail` | Declared error reasons. |
| `ctx.signal` | Cancellation, passed to NSF requests and canvas calls. |
| `ctx.tenantId` | Binds a cursor to its tenant. |

---

## Errors

Declare each tool's contract inline in `errors[]`; repeating a reason across tools is intended. `recovery` is required and is what the caller reads.

- The five service errors (`nsf_unavailable`, `nsf_timeout`, `nsf_rate_limited`, `nsf_rejected_request`, `nsf_format_changed`) are thrown by `nsf-client.ts` with `data: { reason }` and declared with `thrownBy: 'service'`.
- Filter normalization, the query rewrite, clamping, and the cursor store return a failure that the handler throws with `ctx.fail`.
- A side request that fails is logged and counted, not thrown: without `/v2/refine`, counts are left out with a notice, and without `/v2/orgNames`, the bundled organization list is used. A program-name lookup that fails is an error, because guessing would total the wrong set.

---

## Structure

```text
src/
  index.ts                     # createApp() entry point
  config/
    server-config.ts           # NSF_* variables and the registration gates
    sql-gate.ts                # Whether SQL tables are on
  mcp-server/tools/
    definitions/*.tool.ts      # The seven tools
    analysis-notices.ts        # What an analysis says beside its figures
    clamp-limit.ts             # Count inputs and their caps
    render-award.ts            # Shared Markdown for awards and filters
    render-table.ts            # Markdown tables
    sql-only.ts                # Disables a tool while SQL is off
  services/nsf/                # Client, filters (inputs, parameters, notices), query grammar,
                               # spellings, mapper, plain text, contact masking, award numbers,
                               # programs, program-codes.ts, organizations, countries,
                               # reference data
  services/cohort/             # Cohort, its lists and start-date windows, the two parts of a
                               # fiscal year, page reader, cursor store, breakdowns, SQL tables,
                               # caller SQL
skills/nsf-awards-guide/       # Published to agents that use the server
tests/                         # tools/, services/, config/, fuzz/, smoke/, helpers/
docs/design.md
```

---

## Testing

- `tests/helpers/fake-nsf.ts` (`useFakeNsf()`) stands in for NSF under fake timers, so pacing, retries, and time budgets run on a clock the test controls. No test calls NSF.
- `tests/helpers/simulated-nsf.ts` sets the speed of cohort pages for the reader's tests.
- The `*.leak.test.ts` files put a marker in every contact field and require that none comes out. Extend them when a field is added.

---

## Naming

| What | Convention | Example |
|:-----|:-----------|:--------|
| Files | kebab-case with suffix | `search-awards.tool.ts` |
| Tool names | snake_case with the `nsf_` prefix | `nsf_search_awards` |
| Descriptions | Single string or template literal, no `+` concatenation | `'Drop one table from a canvas.'` |

---

## Skills

Two skill trees live at the project root, written for different readers:

| Tree | For | Written by |
|:-----|:----|:-----------|
| `framework-skills/` | Whoever develops this server | The `maintenance` sync (framework skills) |
| `skills/` | The agents that install the server and call its tools | By hand, with the `add-skill` skill |

`skills/nsf-awards-guide/SKILL.md` holds the gates that span calls. Update it when a tool it names changes behavior. It ships in the npm package, the Docker image, and the `.mcpb` bundle; `lint:packaging` validates it.

Development skills are modular instructions. Read them directly when a task matches, e.g. `framework-skills/add-tool/SKILL.md` when adding a tool. `bun run list-skills` prints the full registry. Copy `framework-skills/` into the directory your agent discovers (Claude Code: `.claude/skills/`); after framework updates, the `maintenance` skill re-syncs it.

| Skill | Purpose |
|:------|:--------|
| `setup` | Post-init project orientation |
| `design-mcp-server` | Design tool surface, resources, and services |
| `add-tool` | Scaffold a new tool definition |
| `add-app-tool` | Scaffold an MCP App tool + paired UI resource |
| `add-resource` | Scaffold a new resource definition |
| `add-prompt` | Scaffold a new prompt definition |
| `add-skill` | Author a skill the server publishes in root `skills/` |
| `add-service` | Scaffold a new service integration |
| `add-test` | Scaffold test file for a tool, resource, or service |
| `field-test` | Exercise tools with real inputs, verify behavior, report issues |
| `tool-defs-analysis` | Read-only audit of definition language across the surface |
| `security-pass` | Audit server for MCP-flavored security gaps |
| `code-simplifier` | Post-session cleanup against `git diff` |
| `polish-docs-meta` | Finalize docs, README, metadata, and agent protocol for shipping |
| `git-wrapup` | Land working-tree changes as a commit stack; opens the release PR when the project declares release PR mode |
| `release-pr-review` | Review pass on an open release PR |
| `release-and-publish` | Fast-forward merge + tag + push + npm + MCP Registry + GH Release + Docker |
| `maintenance` | Investigate changelogs, adopt upstream changes, sync skills |
| `orchestrations` | Workflows that chain the skills above |
| `report-issue-framework` | File a bug or feature request against `@cyanheads/mcp-ts-core` via `gh` CLI |
| `report-issue-local` | File a bug or feature request against this server's own repo via `gh` CLI |
| `techniques` | Catalog of response/data-shaping techniques |
| `api-auth` | Auth modes, scopes, JWT/OAuth |
| `api-canvas` | DataCanvas: register tabular data, run SQL, export |
| `api-config` | AppConfig, parseConfig, env vars |
| `api-context` | Context interface, RequestContext, logger, state, multi-round-trip input |
| `api-errors` | McpError, JsonRpcErrorCode, error patterns |
| `api-linter` | Definition linter rule catalog |
| `api-mirror` | MirrorService: local mirror of a bulk upstream dataset |
| `api-services` | LLM, Speech, Graph services |
| `api-testing` | createMockContext, test patterns |
| `api-utils` | Formatting, parsing, security, pagination, scheduling, telemetry helpers |
| `api-telemetry` | OTel catalog: spans, metrics, completion logs, env config |
| `api-workers` | Cloudflare Workers runtime (not a target of this server: DuckDB has no build for it) |

When you complete a skill's checklist, check the boxes and add a completion timestamp at the end (e.g., `Completed: 2026-03-11`).

---

## Commands

**Runtime:** Scripts use Bun's native TypeScript execution — `bun run <cmd>` is the standard invocation. `npm run <cmd>` also works (npm delegates to bun).

| Command | Purpose |
|:--------|:--------|
| `bun run build` | Compile TypeScript |
| `bun run rebuild` | Clean + build |
| `bun run clean` | Remove build artifacts |
| `bun run devcheck` | Lint + format + typecheck + security + changelog sync |
| `bun run audit:fix` | `bun audit fix` — upgrade vulnerable packages to the lowest safe version within existing ranges (`--dry-run` previews, `--latest` rewrites ranges). First response when `devcheck` flags a transitive advisory; then `bun update <name>`, then `bun dedupe` |
| `bun run audit:refresh` | Delete `bun.lock` and reinstall. Last resort after `audit:fix`, `bun update <name>`, and `bun dedupe` — re-resolves every ranged dep (the framework pin included) and rewrites the lockfile as `lockfileVersion: 2` |
| `bun run lint:mcp` | Run the MCP definition linter standalone (rule catalog: `api-linter` skill) |
| `bun run lint:packaging` | Packaging surface checks — `package.json` `author`, `server.json`/`manifest.json` env-var parity, `.mcpbignore` coverage, plugin manifests, the published `skills/` tree (run by devcheck) |
| `bun run list-skills` | Print the skill registry |
| `bun run tree` | Generate directory structure doc |
| `bun run format` | Auto-fix formatting (safe fixes only) |
| `bun run format:unsafe` | Also apply Biome's unsafe autofixes — review the diff; they can change behavior |
| `bun run test` | Run tests (Vitest — use `bun run test`, not `bun test`) |
| `bun run test:coverage` | Run tests with coverage |
| `bun run start:stdio` | Production mode (stdio) |
| `bun run start:http` | Production mode (HTTP) |
| `bun run changelog:build` | Regenerate `CHANGELOG.md` from `changelog/*.md` |
| `bun run changelog:check` | Verify `CHANGELOG.md` is in sync (used by devcheck) |
| `bun run bundle` | Build, pack, and clean a `.mcpb` for one-click Claude Desktop install |
| `bun run release:github` | Create the GitHub Release for a tag |
| `bun run publish-mcp` | Publish `server.json` to the MCP Registry |

**CI is one file.** `.github/workflows/codeql.yml` (scaffolded) is the only GitHub Actions workflow: CodeQL is GitHub-owned end to end, and the file runs only while the repo's CodeQL *default setup* is turned off. Verification — `devcheck`, tests, the release gates — runs locally; don't add a workflow that re-runs it.

---

## Bundling

`bun run bundle` produces a `.mcpb` extension bundle for one-click install in Claude Desktop. `mcpb pack` reads `.mcpbignore`, not `.gitignore`, so every root path the bundle must not ship needs a root-anchored line there (`/docs/`, never `docs/`, which also strips `node_modules/*/docs/`); `lint:packaging` names each missing or unanchored line. Root `skills/` ships on purpose. `scripts/clean-mcpb.ts` then prunes dev dependencies and strips what `.mcpbignore` cannot reach. This server's bundle leaves out `@duckdb/` and fixes `CANVAS_PROVIDER_TYPE=none`. MCPB is stdio-only.

**Adding an env var** touches `server.json` (`environmentVariables[]`, both package entries), `manifest.json` (`mcp_config.env` + `user_config`), `.claude-plugin/plugin.json`, `.codex-plugin/mcp.json` (`env_vars`), `.env.example`, and the README's Configuration table. `lint:packaging` checks that every `user_config` variable in `manifest.json` is in the stdio entry of `server.json`, that every required variable there without a default is in `manifest.json`, that every `user_config` option is wired into `mcp_config.env` as `"X": "${user_config.X}"`, and that an optional string option carries `"default": ""`. A variable that only matters with SQL on stays out of `manifest.json`.

**README install badges** (Claude Desktop `.mcpb`, Codex, GitHub Copilot) and the `encodeURIComponent` config-generation command are described in `framework-skills/polish-docs-meta/references/readme.md`. The Copilot payload sets `CANVAS_PROVIDER_TYPE=duckdb`.

---

## Changelog

Directory-based, grouped by minor series via the `.x` semver-wildcard convention. Source of truth: `changelog/<major.minor>.x/<version>.md` (e.g. `changelog/0.1.x/0.1.1.md`) — one file per release, shipped in the npm package. At release, author the per-version file with a concrete version and date, then run `bun run changelog:build` to regenerate the rollup. `changelog/template.md` is a **pristine format reference** — never edited or moved; read it for the frontmatter + section layout when scaffolding. `CHANGELOG.md` is a **navigation index** (header + link + summary per version), regenerated by `bun run changelog:build` — devcheck hard-fails on drift; never hand-edit it.

Each per-version file opens with YAML frontmatter:

```markdown
---
summary: "One-line headline, ≤350 chars"  # required — powers the rollup index
breaking: false                            # optional — true flags breaking changes
security: false                            # optional — true ONLY for a source-code security fix, never a dependency CVE bump
---

# 0.1.1 — YYYY-MM-DD
...
```

`breaking: true` renders a `· ⚠️ Breaking` badge — use it when consumers must update code on upgrade (signature changes, removed APIs, config renames). `security: true` renders a `· 🛡️ Security` badge and pairs with a `## Security` body section — set it only for a security fix in this server's *own source code*, never for a routine dependency or transitive CVE bump (record those under `## Dependencies`). When both are set, badges render `· ⚠️ Breaking · 🛡️ Security`.

`agent-notes` is an optional free-form field for maintenance agents processing the release downstream. Content here won't appear in the rendered CHANGELOG — it's consumed by agents running the `maintenance` skill. Use it for adoption instructions that don't fit the human-facing sections: new files to create, fields to populate, one-time migration steps. Omit entirely when there's nothing to say.

**Section order:** the Keep a Changelog sequence — Added, Changed, Deprecated, Removed, Fixed, Security — then `Dependencies` last. Include only sections with entries — don't ship empty headers.

**Tag annotations** render as GitHub Release bodies via `--notes-from-tag`. They must be structured markdown — never a flat comma-separated string. Subject omits the version number (GitHub prepends it). See `changelog/template.md` for the full format reference.

---

## Publishing

Every release goes through a straight-through release PR — `git-wrapup`'s "Release PR mode", mode `straight-through`, followed by `release-and-publish`. Direct releases are not permitted. Preserve the commit stack with a local fast-forward merge; never merge through the GitHub UI or `gh pr merge`.

---

## Imports

```ts
// Framework — z is re-exported, no separate zod import needed
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';

// Server's own code — via path alias, from the file that declares the symbol
import { getNsfServices } from '@/services/nsf/nsf-services.js';
```

---

## Checklist

- [ ] Zod schemas: all fields have `.describe()`, only JSON-Schema-serializable types
- [ ] JSDoc `@fileoverview` + `@module` on every file
- [ ] Handlers throw on failure, with a declared `reason` and a recovery the caller can act on
- [ ] `format()` renders every output field
- [ ] NSF fields are optional unless every row has them; a sparse-row test covers the new one
- [ ] No contact field is read; new free text is masked; the leak tests cover it
- [ ] Money follows the rules above, in cents
- [ ] Works with SQL on and off
- [ ] New tool registered in `createApp()` in `src/index.ts`
- [ ] `docs/design.md`, the README, and `skills/nsf-awards-guide/SKILL.md` agree with the change
- [ ] `plugin.json` + `mcp.json`, `.codex-plugin/`, `.claude-plugin/`, `manifest.json`, and `server.json` agree with `package.json`
- [ ] `bun run devcheck` and `bun run test` pass
