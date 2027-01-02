<div align="center">
  <h1>@cyanheads/nsf-awards-mcp-server</h1>
  <p><b>Search US National Science Foundation (NSF) awards, read full records, and total their funding by year, program, institution, and state via MCP. STDIO or Streamable HTTP.</b>
  <div>6 Tools (+1 opt-in)</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.1.5-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/nsf-awards-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/nsf-awards-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/nsf-awards-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/nsf-awards-mcp-server/releases/latest/download/nsf-awards-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22nsf-awards-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fnsf-awards-mcp-server%22%5D%2C%22env%22%3A%7B%22CANVAS_PROVIDER_TYPE%22%3A%22duckdb%22%7D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://nsf-awards.caseyjhand.com/mcp](https://nsf-awards.caseyjhand.com/mcp)

</div>

---

## Overview

US National Science Foundation awards since the 1950s: who got them, for what, and how much. Find the researchers funded on a topic, rank universities by the CAREER money they got in fiscal 2025, or read what a finished award produced. No API key needed.

### Tools

| Tool | Description |
|:---|:---|
| `nsf_search_awards` | Find awards by topic, person, institution, state, program, size, status, or date, with optional counts by state, directorate, and size |
| `nsf_get_awards` | Read full records by award number: abstract, people, yearly funding, publications, and the final outcomes report |
| `nsf_analyze_funding` | Total the money of a set of awards by fiscal year, division, program, institution, and state |
| `nsf_dataframe_describe` | List the SQL tables an analysis left behind, with their columns |
| `nsf_dataframe_query` | Run a read-only SQL SELECT over those tables |
| `nsf_dataframe_drop` | Drop one of those tables; not listed unless `NSF_DATAFRAME_DROP_ENABLED=true` |
| `nsf_list_reference` | Look up division codes, award types, query syntax, what each field means, and what NSF leaves out |

The `nsf_dataframe_*` tools need `CANVAS_PROVIDER_TYPE=duckdb`, which the [install commands](#getting-started) set.

Ships the [`nsf-awards-guide`](./skills/nsf-awards-guide/SKILL.md) agent skill (`skill://nsf-awards-guide/SKILL.md`): checks before quoting a total, a trend, or a search that found nothing.

## Capability reference

### `nsf_search_awards` <sub>tool</sub>

- `query` searches titles and abstracts with `"phrases"`, `*` and `?` wildcards, `AND`, `OR`, `NOT`, and parentheses. Supply both sides of `AND` and `OR`. Use `microb*` to find microbe, microbes, and microbial
- Filter by investigator, program officer, awardee (name, UEI, state, or country), place of work (institution, state, country, or congressional district), directorate, division, ALN, award type, `status`, amount, and award, start, or expiration date
- For a university system, copy `awardee.parent_uei` from a search or detail row into `awardee_parent_uei`. Only awards with that recorded parent match. Add `awardee_uei` to narrow to one recipient
- `programs` takes names, acronyms, or codes, NSF-wide initiatives included: `Computational Mathematics`, `LTER`, `CAREER`. A name that fits several fails as `ambiguous_program` with every matching code, name and kind
- `sort` is `newest` start date first (default) or `award_number`, the one to use for reading a whole list; there is no ranking by relevance. `limit` is 25 by default and 250 at most, and `offset` reaches the first 10,000 matches
- `facets: true` counts every match by state, country, directorate, award type, and size
- `min_obligated`, `max_obligated` and size facets use NSF’s reported total. Search shows `reported_obligated` alongside `obligated_amount` when the two differ, including transfers with a net of $0
- Permafrost microbes, 2018 to 2020: `{ "query": "permafrost microb*", "start_date_from": "2018-01-01", "start_date_to": "2020-12-31" }`
- Awards in Massachusetts that NSF ended early: `{ "status": "terminated", "awardee_states": ["MA"], "facets": true }`

---

### `nsf_get_awards` <sub>tool</sub>

- `ids` takes award numbers as papers print them (`DMR-1420634`, `NSF Award No. 1420634`, `DMS-09-06392`), nsf.gov award links, and USAspending IDs such as `ASST_NON_1420634_049`
- One call reads the first 75 numbers and returns the rest in `deferred_ids`. Numbers with no award, and entries that aren't award numbers, come back in `not_found`
- Each record has the abstract, investigators, awardee, program codes, and dollars by fiscal year. `include` adds `publications` (citations with DOIs and free full-text links, paged with `publications_offset` and `publications_limit`, default 100 and cap 250) and `project_outcomes`, the grantee's final report
- A citation can have several identifiers. Check `doi` and `additional_dois` before choosing the paper or its correction. Each citation occupies one row
- What a CAREER award on materials for energy storage produced: `{ "ids": ["NSF Award No. 1454151"], "include": ["publications", "project_outcomes"] }`

---

### `nsf_analyze_funding` <sub>tool</sub>

- Takes the `nsf_search_awards` filters, or `fiscal_year`, or both, and reads every matching award, up to 25,000. More fails as `cohort_too_large`
- One call can take most of a minute. A large set returns `complete: false` and a `cursor` to call again with, and totals come once every award has been read
- Returns `obligated_total`, `median_obligated`, how many awards NSF ended early, and breakdowns by year, directorate, award type, division, program, awardee, and state, with the largest awards
- `top` sets the rows for divisions, programs, awardees, states, and largest awards (default 10, at most 500). Page them with `top_offset` and the `cursor`, which lasts 30 minutes after its last use
- `fiscal_year`, from 1978 on, counts money committed during that federal fiscal year. `unsplit_awards` shows awards with no usable yearly split separately. Without `fiscal_year`, totals cover the lifetimes of the selected awards
- Universities by CAREER money in fiscal 2025: `{ "programs": ["CAREER"], "fiscal_year": 2025 }`
- For a trend, set `expiration_date_from` to the first day of the first year, send no other date or `status`, and read `by_obligation_year`. Even those years can miss commitments recorded after expiration and money with no yearly split (`unallocated_amount`). For example, use this for long-term ecological research from fiscal 2016 on `{ "programs": ["LTER"], "expiration_date_from": "2015-10-01" }`

---

### `nsf_dataframe_describe` <sub>tool</sub>

- Takes the `canvas_id` that a finished analysis returns in `dataset`, and lists each table with its columns, types, row count, and the filters behind it
- Each analysis adds `awards_<suffix>`, one row per award, and `obligations_<suffix>`, one row per award and fiscal year
- Pass the same `canvas_id` to another `nsf_analyze_funding` call to put its tables beside the first

---

### `nsf_dataframe_query` <sub>tool</sub>

- Takes a `canvas_id` and one `SELECT` in `sql` (DuckDB). `limit` is 25 rows by default and 1,000 at most; `offset` reaches the first 10,000
- A query can run for 30 seconds and return up to 500 columns. For wide rows, lower `limit` to reduce the size of each page
- States by long-term ecological research money in fiscal 2025, from the tables of the `LTER` analysis above:

  ```sql
  SELECT a.awardee_state, SUM(o.amount) AS obligated
  FROM obligations_k3f9x2 o JOIN awards_k3f9x2 a ON a.id = o.award_id
  WHERE o.fiscal_year = 2025
  GROUP BY a.awardee_state ORDER BY obligated DESC
  ```

---

### `nsf_dataframe_drop` <sub>tool</sub>

- Takes a `canvas_id` and a `table_name`, and returns `dropped: false` when there is no such table
- Needs `NSF_DATAFRAME_DROP_ENABLED=true`. Tables also expire by themselves, 24 hours after their last use by default

---

### `nsf_list_reference` <sub>tool</sub>

- `topic` is `organizations`, `award_types`, `assistance_listings`, `query_syntax`, `fields`, or `coverage`; `contains` keeps the entries that hold all of its words
- `contains` accepts pasted terms such as `“Fellowship Award”` and `MPS–Core`. Omit it to list the whole topic
- NSF renumbered its divisions in 2026, so one field can have an old code and a new one. `organizations` lists both, notes former names that resolve to a current code, and marks the new ones

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

NSF-specific:

- Only funded awards are published. There are no declined proposals or reviews, so a success rate can't be worked out from them. NSF gives its own on [NSF by the Numbers](https://www.nsf.gov/about/nsf-by-the-numbers)
- Dollars are obligations, money NSF has committed. What was paid out is in [USAspending](https://www.usaspending.gov/)
- `obligated_amount` uses the yearly sum because NSF’s reported total can still include money it took back. A sum slightly above the reported figure also counts if rounding explains the difference. A larger excess or missing lines leave the reported amount without a yearly split. Full records and SQL tables include `reported_obligated` whenever available
- Old records are thin. Most awards from before 1976 have only a title, awardee, state, amount, and start and expiration dates, and few from before 1990 have an abstract
- NSF's search joins words with OR and ignores parentheses. `query` is read as ordinary Boolean logic and rewritten for it, or refused with the reason
- NSF's email, phone, street address, and ZIP fields are never returned, email addresses and phone numbers in text are masked (a postal address typed into an abstract is not detected), fellows' home cities are withheld, and a fellow's performance site is shown only when it is a host institution
- The data comes from NSF's public [award API](https://resources.research.gov/common/webapi/awardapisearch-v1.htm). NSF does not run or endorse this project. Courtesy: U.S. National Science Foundation

Agent-friendly output:

- Search and analysis return `applied_filters`, the filters as understood, with codes resolved. A malformed value is an error; NSF itself ignores many without saying so
- `notice` says what a result leaves out, what it can mix up, or what to try next
- An unfinished analysis gives no totals, and an award whose money can't be read is named in `unreadable_awards`, never counted as zero
- Errors have a stable `reason`, such as `ambiguous_program`, `cohort_too_large`, or `nsf_timeout`, and a recovery step

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http nsf-awards-mcp-server https://nsf-awards.caseyjhand.com/mcp
```

Or run it locally:

```sh
claude mcp add nsf-awards-mcp-server -e CANVAS_PROVIDER_TYPE=duckdb -- npx -y @cyanheads/nsf-awards-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "nsf-awards-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/nsf-awards-mcp-server"],
      "env": { "CANVAS_PROVIDER_TYPE": "duckdb" }
    }
  }
}
```

`npx` needs Node.js 24 or later. Without `CANVAS_PROVIDER_TYPE=duckdb`, or where DuckDB can't load, the `nsf_dataframe_*` tools are not listed and everything else works the same. The Claude Desktop bundle always runs that way. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `CANVAS_PROVIDER_TYPE` | `duckdb` turns on SQL tables and the tools that read them; `none` turns them off. | `none` |
| `NSF_CLAMP_LIMITS` | Lower a `limit`, `top`, or `publications_limit` above its cap and say so. `false` rejects the call as `limit_too_large`. | `true` |
| `NSF_DATAFRAME_DROP_ENABLED` | `true` lists `nsf_dataframe_drop` when SQL tables are on. | `false` |
| `CANVAS_TTL_MS` | How long a canvas of SQL tables lasts after its last use, in milliseconds, up to 7 days from its creation. | `86400000` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). A relative path resolves against the application root, which for an installed server is the server package's own directory. | `<app-root>/logs` |
| `LOG_TOOL_FAILURE_PAYLOADS` | Log each failed tool call's arguments and result, redacted by key name and capped at `LOG_TOOL_FAILURE_PAYLOAD_MAX_BYTES` (default `16384`). A secret inside a free-form value is not redacted. | `false` |
| `OTEL_ENABLED` | Enable [OpenTelemetry instrumentation](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry) (spans, metrics, completion logs). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+).

- **Clone and install:**

  ```sh
  git clone https://github.com/cyanheads/nsf-awards-mcp-server.git
  cd nsf-awards-mcp-server && bun install
  cp .env.example .env   # sets CANVAS_PROVIDER_TYPE=duckdb
  ```

- **Build and run:**

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:http   # http://localhost:3010/mcp
  # or
  bun run start:stdio
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck     # Lint, format, typecheck, security
  bun run test         # Vitest test suite
  bun run lint:mcp     # Validate MCP definitions against spec
  ```

### Docker

```sh
docker run --rm -p 3010:3010 ghcr.io/cyanheads/nsf-awards-mcp-server:latest
```

The image defaults to HTTP transport on port 3010, stateless session mode, SQL tables on, and logs to `/var/log/nsf-awards-mcp-server`. To run it over stdio from an MCP client, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/nsf-awards-mcp-server:latest"]`. To build locally, `docker build -t nsf-awards-mcp-server .`; OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

Cursors and SQL tables belong to one process, so with several instances, route each caller to the same one. SQL runs inside that process too: give a deployment that others can reach a memory limit, and let it restart when it exits.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point: registers the tools and starts the NSF services. |
| `src/config` | Server environment variables, and the check that decides whether SQL is on. |
| `src/mcp-server/tools` | Tool definitions (`definitions/*.tool.ts`) and their shared rendering and limits. |
| `src/services/nsf` | NSF client, filters, query rewrite, award numbers, award mapping, plain text, contact masking, programs and organizations. |
| `src/services/cohort` | Reading a whole set of awards, its totals, the cursor store, and the SQL tables. |
| `skills` | The skill published to agents that use the server. |
| `scripts` | Build, devcheck, and lint tooling. |
| `tests` | Tool, service, fuzz, and smoke tests. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) and [`AGENTS.md`](./AGENTS.md) for development guidelines and architectural rules. The short version:

- Handlers throw, the framework catches — no `try/catch` in tool logic
- Use `ctx.log` for logging, `ctx.state` for storage
- Register new tools in the `createApp()` array in `src/index.ts`
- Wrap NSF calls: validate the raw response → normalize to a domain type → return the output schema; never fabricate a field NSF left out

How each tool behaves, and why, is in [`docs/design.md`](./docs/design.md).

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.
