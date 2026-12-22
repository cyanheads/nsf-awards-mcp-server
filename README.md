<div align="center">
  <h1>@cyanheads/nsf-awards-mcp-server</h1>
  <p><b>Search US National Science Foundation awards and total funding by state, institution, or program via MCP. STDIO or Streamable HTTP.</b>
  <div>6 Tools (+1 opt-in)</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.1.1-blue.svg?style=flat-square)](./CHANGELOG.md) [![npm](https://img.shields.io/npm/v/@cyanheads/nsf-awards-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/nsf-awards-mcp-server) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/nsf-awards-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.5.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.4.4-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/nsf-awards-mcp-server/releases/latest/download/nsf-awards-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22nsf-awards-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fnsf-awards-mcp-server%22%5D%2C%22env%22%3A%7B%22CANVAS_PROVIDER_TYPE%22%3A%22duckdb%22%7D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

---

## Overview

US National Science Foundation awards: grants, cooperative agreements, contracts, and fellowships from the 1950s on. Find awards by topic, investigator, institution, place, program, or date, read them with their abstracts, publications, and outcomes reports, and total their money by fiscal year, division, program, awardee, and state. No API key required.

The data comes from the public award API of the U.S. National Science Foundation (`api.nsf.gov`). This project is independent: NSF does not run or endorse it. Courtesy: U.S. National Science Foundation.

What the data is, and is not:

- **Funded awards only.** NSF publishes no declined proposals, reviewers, or reviews, so a success rate cannot be worked out.
- **Obligations, not spending.** A dollar figure is money NSF has committed, net of money it took back. What was paid out is in [USAspending](https://www.usaspending.gov/).
- **Contact details and fellows' places are withheld.** NSF's email, phone, street address, and ZIP fields are never returned, and email addresses and phone numbers found in text are masked. A postal address typed into an abstract is not detected. For a person who holds an award in their own name, as fellows do, the city is withheld, and the performance site is given only when it is a host institution, without its city.
- **Old records are thin.** Most awards from before 1976 have only a title, awardee, state, amount, and start and expiration dates. Few awards from before 1990 have an abstract.

### Tools

| Tool | Description |
|:---|:---|
| `nsf_search_awards` | Search awards with filters, with optional counts by state, country, directorate, award type, and size |
| `nsf_get_awards` | Read full records by award number, with publications and outcomes reports on request |
| `nsf_analyze_funding` | Total the money of every award in a set and break it down |
| `nsf_dataframe_describe` | List the SQL tables an analysis staged, with their columns |
| `nsf_dataframe_query` | Run one read-only SELECT over those tables |
| `nsf_dataframe_drop` | Drop one of those tables; opt-in via `NSF_DATAFRAME_DROP_ENABLED=true` |
| `nsf_list_reference` | Look up organization codes, award types, assistance listings, query syntax, field meanings, and coverage |

The three `nsf_dataframe_*` tools need SQL tables, which are on when `CANVAS_PROVIDER_TYPE=duckdb`. The install commands below set it.

### Skills

| Skill | Description |
|:---|:---|
| `nsf-awards-guide` | Money in one fiscal year, fields split by the 2026 division codes, managed and co-funded programs, terminated awards, namesakes, and what an empty search proves |

The skill is in [`skills/nsf-awards-guide/SKILL.md`](./skills/nsf-awards-guide/SKILL.md). Plugin hosts load it from the package, and MCP clients that support the Skills extension read it from the server as `skill://nsf-awards-guide/SKILL.md`.

## Capability reference

### `nsf_search_awards` <sub>tool</sub>

- `query` reads titles and abstracts, with `"phrases"`, `*` and `?` wildcards, `OR`, `NOT`, and parentheses; a word matches only as written, so `microb*` is what finds microbe and microbial. Other filters cover investigator, program officer, awardee name or UEI, state, congressional district, directorate, division, program or initiative (by name, acronym, or code), ALN, award type, status, amount, and award, start, and expiration dates
- Results are ordered by `newest` start date (default) or `award_number`, never by relevance; use `award_number` to read a whole list. `limit` defaults to 25 and caps at 250, paged with `offset` / `next_offset` through the first 10,000 matches. `facets: true` also counts every match by state, country, directorate, award type, and size
- `applied_filters` shows the filters as understood, with program codes resolved; a name that fits several programs fails as `ambiguous_program` with the candidates

---

### `nsf_get_awards` <sub>tool</sub>

- Up to 1,000 award numbers in `ids`, of which the first 75 are read and the rest returned in `deferred_ids`; `1420634`, `DMR-1420634`, `NSF 1420634`, an nsf.gov award link, and `ASST_NON_1420634_049` are all accepted
- Each record has the abstract, investigators, awardee, performance site, program and reference codes, and obligations by fiscal year; `include` adds `publications` (citations with DOIs and free full-text links) and `project_outcomes`
- `obligated_amount` is the smaller of NSF's reported figure and the sum of the fiscal-year lines, and `reported_obligated` is NSF's own; numbers with no award come back in `not_found` as `no_such_award` or `not_an_award_number`

---

### `nsf_analyze_funding` <sub>tool</sub>

- Takes the `nsf_search_awards` filters, at least one, and reads every matching award, up to 9,999; more fails as `cohort_too_large`. A set too large for one call returns `complete: false` and a `cursor`, and totals come once every award has been read
- Returns `obligated_total`, `median_obligated`, a count and total of terminated awards, and breakdowns by obligation year, award year, directorate, award type, division, managing program, awardee, and state. `top` sets the rows in the last four (default 10, caps at 500), paged with `top_offset` and the `cursor`, which lasts 30 minutes after its last use
- Date filters choose awards, not dollars: `obligated_total` is whole-life money. For one fiscal year, set `award_date_from` six fiscal years earlier, leave `award_date_to` unset, and read that year in `by_obligation_year`
- With SQL tables on, `dataset` names two tables of the awards behind the totals; pass `canvas_id` to put a second set beside an earlier one

---

### `nsf_dataframe_describe` <sub>tool</sub>

- `canvas_id` from an analysis; lists each table with its columns, types, row count, and the filters behind it
- Each analysis adds `awards_<suffix>`, one row per award, and `obligations_<suffix>`, one row per award and fiscal year; join `obligations.award_id` to `awards.id`

---

### `nsf_dataframe_query` <sub>tool</sub>

- `canvas_id` and `sql` (DuckDB dialect), with `offset` and `limit` (default 25)
- One `SELECT` per call, pages of at most 1,000 rows and 4 MB, and no `range`, `generate_series`, or other functions that make many rows or long values from a count

---

### `nsf_dataframe_drop` <sub>tool</sub>

- `canvas_id` and `table_name`; returns `dropped: false` when the canvas has no such table
- Off unless `NSF_DATAFRAME_DROP_ENABLED=true` and SQL tables are on

---

### `nsf_list_reference` <sub>tool</sub>

- `topic` is `organizations`, `award_types`, `assistance_listings`, `query_syntax`, `fields`, or `coverage`; `contains` keeps the entries that hold all of its words
- `organizations` gives directorate and division codes and marks the divisions created in the 2026 reorganization, where one field can have an old code and a new one

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

NSF-specific:

- Filter values are checked and normalized here, because NSF ignores many malformed ones without saying so
- `query` is read as ordinary Boolean logic and rewritten for NSF's search, which ignores parentheses; a query NSF cannot express is refused with the correction
- Programs and NSF-wide initiatives can be named (`LTER`, `CAREER`, Computational Mathematics) without looking up a code first
- NSF's reported total and its fiscal-year lines can disagree; search, full records, and analysis all take the smaller one as `obligated_amount`
- All callers share a few paced connections to NSF, and analyses use their own, so a long total does not hold up a search

Agent-friendly output:

- `applied_filters` on search and analysis, and a `notice` that says what a result leaves out or what to try next
- No partial totals: an unfinished analysis returns a `cursor` and no figures, and an award whose money cannot be read is named in `unreadable_awards`
- Declared error reasons with a recovery step; `cohort_too_large` adds the counts by directorate when the matches span several

## Getting started

Needs Node.js 24 or later, or Bun 1.4.4 or later. No account or key.

Add it to Claude Code:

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

`CANVAS_PROVIDER_TYPE=duckdb` turns on the SQL tables. Without it every total and breakdown still works, and the `nsf_dataframe_*` tools are not listed. DuckDB is an optional dependency; where it cannot load, the server logs a warning and runs without SQL. The Claude Desktop bundle leaves DuckDB out, so it has no SQL tools.

For Docker or a source build, see [Running the server](#running-the-server).

### Example calls

The results below are what NSF returned on December 22, 2026. A search:

```json
{ "name": "nsf_search_awards", "arguments": { "query": "permafrost microb*", "start_date_from": "2018-01-01", "start_date_to": "2020-12-31" } }
```

It matches 21 awards (`total`). The same filters given to `nsf_analyze_funding` read all 21:

```json
{ "name": "nsf_analyze_funding", "arguments": { "query": "permafrost microb*", "start_date_from": "2018-01-01", "start_date_to": "2020-12-31", "top": 3 } }
```

`obligated_total` is 24569607 and `median_obligated` is 572375, with obligations in fiscal years 2018 through 2025. `dataset` names a canvas and its two tables, which SQL can group another way. The table suffix and `canvas_id` differ on every run:

```json
{ "name": "nsf_dataframe_query", "arguments": { "canvas_id": "Zrw7N238v8", "sql": "SELECT awardee_state, COUNT(*) AS awards, SUM(obligated_amount) AS obligated FROM awards_969zc8 GROUP BY awardee_state ORDER BY obligated DESC, awardee_state", "limit": 3 } }
```

| awardee_state | awards | obligated |
| :-- | :-- | :-- |
| OH | 3 | 12720239 |
| TX | 1 | 2084290 |
| AZ | 3 | 2060644 |

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `CANVAS_PROVIDER_TYPE` | `duckdb` turns on SQL tables and lists `nsf_dataframe_describe` and `nsf_dataframe_query`; `none` turns them off. | `none` |
| `NSF_CLAMP_LIMITS` | Lower a `limit` or `top` above its cap and say so. `false` rejects the call as `limit_too_large`. | `true` |
| `NSF_DATAFRAME_DROP_ENABLED` | `true` lists `nsf_dataframe_drop` when SQL tables are on. | `false` |
| `CANVAS_TTL_MS` | How long a canvas lasts after its last use, in milliseconds. | `86400000` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<app-root>/logs` |
| `LOG_TOOL_FAILURE_PAYLOADS` | Log each failed tool call's arguments and result, redacted by key name and capped at `LOG_TOOL_FAILURE_PAYLOAD_MAX_BYTES` (default `16384`). A secret inside a free-form value is not redacted. | `false` |
| `OTEL_ENABLED` | Enable [OpenTelemetry instrumentation](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry) (spans, metrics, completion logs). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

- **Clone and install:**

  ```sh
  git clone https://github.com/cyanheads/nsf-awards-mcp-server.git
  cd nsf-awards-mcp-server && bun install
  cp .env.example .env   # sets CANVAS_PROVIDER_TYPE=duckdb
  ```

- **Build and run:**

  ```sh
  bun run rebuild
  bun run start:http   # or start:stdio; HTTP listens at http://localhost:3010/mcp
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck     # Lint, format, typecheck, security
  bun run test         # Vitest test suite
  bun run lint:mcp     # Validate MCP definitions against spec
  ```

### Docker

```sh
docker run --rm -e CANVAS_PROVIDER_TYPE=duckdb -p 3010:3010 ghcr.io/cyanheads/nsf-awards-mcp-server:latest
```

The image defaults to HTTP transport on port 3010, stateless session mode, SQL tables on, and logs to `/var/log/nsf-awards-mcp-server`. To run it over stdio from an MCP client, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "-e", "CANVAS_PROVIDER_TYPE=duckdb", "ghcr.io/cyanheads/nsf-awards-mcp-server:latest"]`. To build locally, `docker build -t nsf-awards-mcp-server .`; OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

Cursors and canvases live in one process, so several instances need each caller routed to the same one. SQL runs inside that process, and a deployment that others can reach should run under a memory limit and restart when it exits.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point: registers the tools and starts the NSF services. |
| `src/config` | Server environment variables, and the check that decides whether SQL is on. |
| `src/mcp-server/tools` | Tool definitions (`definitions/*.tool.ts`) and their shared rendering and limits. |
| `src/services/nsf` | NSF client, filters, query rewrite, award mapping, contact masking, programs and organizations. |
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

The design and the measurements behind it are in [`docs/design.md`](./docs/design.md).

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.
