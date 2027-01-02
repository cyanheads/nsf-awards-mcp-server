# nsf-awards-mcp-server - Directory Structure

Generated on: 2027-01-02 05:47:27

```text
nsf-awards-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   └── template.md
├── docs/
│   └── design.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── refresh-program-codes.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── nsf-awards-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   ├── server-config.ts
│   │   └── sql-gate.ts
│   ├── mcp-server/
│   │   └── tools/
│   │       ├── definitions/
│   │       │   ├── analyze-funding.tool.ts
│   │       │   ├── dataframe-describe.tool.ts
│   │       │   ├── dataframe-drop.tool.ts
│   │       │   ├── dataframe-query.tool.ts
│   │       │   ├── get-awards.tool.ts
│   │       │   ├── list-reference.tool.ts
│   │       │   └── search-awards.tool.ts
│   │       ├── analysis-notices.ts
│   │       ├── clamp-limit.ts
│   │       ├── render-award.ts
│   │       ├── render-table.ts
│   │       └── sql-only.ts
│   ├── services/
│   │   ├── cohort/
│   │   │   ├── award-list.ts
│   │   │   ├── breakdowns.ts
│   │   │   ├── caller-sql.ts
│   │   │   ├── cohort-reader.ts
│   │   │   ├── cohort-store.ts
│   │   │   ├── cohort-tables.ts
│   │   │   ├── cohort.ts
│   │   │   ├── fiscal-year-set.ts
│   │   │   └── start-windows.ts
│   │   └── nsf/
│   │       ├── award-filters.ts
│   │       ├── award-mapper.ts
│   │       ├── award-numbers.ts
│   │       ├── contact-details.ts
│   │       ├── countries.ts
│   │       ├── filter-notices.ts
│   │       ├── filter-parameters.ts
│   │       ├── fold-name.ts
│   │       ├── html-to-markdown.ts
│   │       ├── match-counts.ts
│   │       ├── nsf-client.ts
│   │       ├── nsf-services.ts
│   │       ├── organizations.ts
│   │       ├── plain-text.ts
│   │       ├── program-codes.ts
│   │       ├── programs.ts
│   │       ├── publication-identifiers.ts
│   │       ├── query-grammar.ts
│   │       ├── reference-data.ts
│   │       ├── spellings.ts
│   │       └── us-date.ts
│   └── index.ts
├── tests/
│   ├── config/
│   │   ├── server-config.test.ts
│   │   └── sql-gate.test.ts
│   ├── fuzz/
│   │   ├── analyze-funding.fuzz.test.ts
│   │   ├── dataframe-tools.fuzz.test.ts
│   │   ├── get-awards.fuzz.test.ts
│   │   ├── list-reference.fuzz.test.ts
│   │   ├── query-grammar.fuzz.test.ts
│   │   └── search-awards.fuzz.test.ts
│   ├── helpers/
│   │   ├── analysis.ts
│   │   ├── award-matches.ts
│   │   ├── award-rows.ts
│   │   ├── category-counts.ts
│   │   ├── cohort-rows.ts
│   │   ├── cohorts.ts
│   │   ├── count-steps.ts
│   │   ├── fake-nsf.ts
│   │   ├── program-lists.ts
│   │   ├── publication-rows.ts
│   │   ├── sent-queries.ts
│   │   ├── simulated-nsf.ts
│   │   ├── sql-tables.ts
│   │   ├── tool-results.ts
│   │   └── without-sql.ts
│   ├── services/
│   │   ├── cohort/
│   │   │   ├── award-list.test.ts
│   │   │   ├── breakdowns.property.test.ts
│   │   │   ├── breakdowns.test.ts
│   │   │   ├── cohort-reader.test.ts
│   │   │   ├── cohort-row.test.ts
│   │   │   ├── cohort-store.test.ts
│   │   │   ├── cohort-tables.test.ts
│   │   │   ├── cohort.property.test.ts
│   │   │   ├── cohort.test.ts
│   │   │   ├── fiscal-year-set.test.ts
│   │   │   ├── read-cohort-page.test.ts
│   │   │   ├── resume.property.test.ts
│   │   │   └── start-windows.test.ts
│   │   └── nsf/
│   │       ├── award-filters.test.ts
│   │       ├── award-mapper.test.ts
│   │       ├── award-numbers.test.ts
│   │       ├── contact-details.test.ts
│   │       ├── countries.test.ts
│   │       ├── fold-name.test.ts
│   │       ├── html-to-markdown.test.ts
│   │       ├── match-counts.test.ts
│   │       ├── nsf-client.test.ts
│   │       ├── nsf-services.test.ts
│   │       ├── organizations.entries.test.ts
│   │       ├── organizations.test.ts
│   │       ├── plain-text.test.ts
│   │       ├── programs.test.ts
│   │       ├── query-grammar.test.ts
│   │       ├── reference-data.test.ts
│   │       └── spellings.test.ts
│   ├── smoke/
│   │   ├── funding-tables.smoke.test.ts
│   │   ├── get-awards.smoke.test.ts
│   │   ├── list-reference.smoke.test.ts
│   │   └── search-awards.smoke.test.ts
│   ├── tools/
│   │   ├── analyze-funding.cursor.test.ts
│   │   ├── analyze-funding.leak.test.ts
│   │   ├── analyze-funding.no-canvas.test.ts
│   │   ├── analyze-funding.no-duckdb.test.ts
│   │   ├── analyze-funding.strict.test.ts
│   │   ├── analyze-funding.tables.test.ts
│   │   ├── analyze-funding.tool.test.ts
│   │   ├── award-filters.test.ts
│   │   ├── clamp-limit.test.ts
│   │   ├── dataframe-describe.tool.test.ts
│   │   ├── dataframe-drop.tool.test.ts
│   │   ├── dataframe-query.limits.test.ts
│   │   ├── dataframe-query.strict.test.ts
│   │   ├── dataframe-query.tool.test.ts
│   │   ├── dataframe-query.turns.test.ts
│   │   ├── dataframe.leak.test.ts
│   │   ├── get-awards.leak.test.ts
│   │   ├── get-awards.outcomes.test.ts
│   │   ├── get-awards.tool.test.ts
│   │   ├── list-reference.tool.test.ts
│   │   ├── render-award.test.ts
│   │   ├── search-awards.leak.test.ts
│   │   ├── search-awards.strict.test.ts
│   │   └── search-awards.tool.test.ts
│   └── index.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
