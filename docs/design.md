# nsf-awards-mcp-server — Design

How the server behaves, why, and what was measured. Descriptions, notices, error recoveries, and output schemas are in the tool definitions (`src/mcp-server/tools/definitions/`), `src/mcp-server/tools/analysis-notices.ts`, `src/services/nsf/award-filters.ts`, and `src/services/nsf/filter-notices.ts`, and are not repeated here.

## MCP Surface

### Tools

| Name | Description | Key inputs | Annotations |
|:--|:--|:--|:--|
| `nsf_search_awards` | Search awards with filters; optional counts over every match | award filters, `sort`, `facets`, `offset`, `limit` | `readOnlyHint`, `idempotentHint`, `openWorldHint` |
| `nsf_get_awards` | Full records by award number | `ids`, `include`, `publications_offset`, `publications_limit` | same |
| `nsf_analyze_funding` | Total and break down the money of every award in a set | award filters, `fiscal_year`, `top`, `top_offset`, `cursor`, `canvas_id` | `readOnlyHint`, `openWorldHint` |
| `nsf_dataframe_describe` | List the tables on a canvas | `canvas_id` | `readOnlyHint`, `idempotentHint`, `openWorldHint: false` |
| `nsf_dataframe_query` | One read-only SELECT over those tables | `canvas_id`, `sql`, `offset`, `limit` | same as describe |
| `nsf_dataframe_drop` | Drop one table | `canvas_id`, `table_name` | `readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: true`, `openWorldHint: false` |
| `nsf_list_reference` | Decode organizations, award types, assistance listings, query syntax, fields, coverage | `topic`, `contains` | `readOnlyHint`, `idempotentHint`, `openWorldHint` |

The three dataframe tools are wrapped in `disabledTool()` unless `CANVAS_PROVIDER_TYPE` is `duckdb` and DuckDB loads (see Config), so they are absent from `tools/list` where they cannot work. `nsf_dataframe_drop` also needs `NSF_DATAFRAME_DROP_ENABLED=true`. No tool declares `auth` scopes: every record is public and the server writes nothing upstream.

### Resources and Prompts

None. The published skill (see Published Skill) is served by `createApp({ skills: 'skills' })`.

## Overview

The server reads the US National Science Foundation's award database: grants, cooperative agreements, contracts, and fellowships back to the 1950s, with investigators, institution, program, dates, obligations by fiscal year, abstracts, publications, and outcomes reports. It finds funded work, reads it, and totals the money. It is for researchers looking for funded work and collaborators, grant writers asking what a program funds and at what size, science-policy analysts, and journalists.

**Terms.** An *award number* is seven digits, zero-padded, always a string (`0644371`); some from before 1976 have a letter in the third or fourth place (`64E5091`). An *obligation* is money NSF has committed, not money spent. A *fiscal year* runs October 1 through September 30 and is named for the year it ends. *Directorates* and *divisions* are NSF's two organization levels, each with an 8-digit code (`03000000` MPS, `03210000` MMS). A *program element* is the budget line that funds an award (`127100` Computational Mathematics); an award can have several, and its *managing program* is the one that runs it. A *reference code* is a tag across programs (`1045` CAREER). An *ALN* is an Assistance Listing Number (`47.049`), and a *UEI* is the federal identifier of an awardee organization. A *cohort* is every award matching one set of filters. A *canvas* is an in-process DuckDB workspace from the framework, addressed by an unguessable 10-character `canvas_id`.

## Requirements

- Read-only, keyless, public data. STDIO and Streamable HTTP, `sessionMode: 'stateless'`, under Node (`node dist/index.js`) and Bun. Cloudflare Workers are out of scope because DuckDB has no build for them.
- Everything except SQL works without DuckDB. The `.mcpb` bundle fixes `CANVAS_PROVIDER_TYPE=none`.
- NSF states that award data and abstracts are in the public domain, and that publications belong to their publishers. The server returns citations and links for publications, never their text, and credits "Courtesy: U.S. National Science Foundation".
- Contact details never leave the service layer (see People and Contact Details).
- A page is the caller's `limit`. Nothing trims a response by bytes.
- `content[]` and `structuredContent` carry the same data, whole.
- A call ends inside a 60-second client timeout.

## NSF API

Base `https://api.nsf.gov/services`, JSON over GET, no authentication, no published rate limit. Behavior and sizes were measured December 2026. [Documentation](https://resources.research.gov/common/webapi/awardapisearch-v1.htm) covers only the first route; the others are the ones NSF's own search page calls.

| Route | Used for | If it fails |
|:--|:--|:--|
| `/v1/awards.json` | Search, batch by award number, cohort reads | The call fails |
| `/v2/refine` | Counts by state, country, directorate, award type, size band | Facets and exact totals past 10,000 are omitted with a notice |
| `/v2/pgmElesLookup/{term}/false/{size}`, `/v2/pgmRefsLookup/{term}/{size}` | Program names to codes | A call that named a program fails; codes and bundled acronyms need no lookup |
| `/v2/orgNames` | 118 organization codes as `{"03210000": "MMS - Mathematical Science Section"}` | The bundled copy is used |

- **Envelope:** `{ response: { award: [...], metadata: { offset, rpp, totalCount } } }`.
- **Paging:** `offset` is 0-based and `rpp` is the page size. `rpp=0` returns the count alone in about 0.3 s. Documentation caps `rpp` at 25; larger pages work today.
- **The 10,000 wall is silent.** When `offset + rpp` passes 10,000 the answer is HTTP 200, no awards, `totalCount: 0`, the same as no matches.
- **Totals stop at 10,000,** which then means "at least". The five size bands from `/v2/refine` sum to the real total. NSF says totals past 3,000 can be off by a small margin.
- **Order:** the default is start date, newest first, and ties reorder between requests, so offset pages can repeat or miss rows. `sortKey=awardNumber` is stable, ascending only, and compares text, so awards from 2000 on (`0…` to `2…`) come before older ones (`6…` to `9…`). Nothing ranks by relevance or amount.
- **Batch:** `id=<a>,<b>&rpp=<count>` returns the awards that exist; an unknown number is simply absent.
- **Historical awards.** NSF loaded about 111,000 awards, nearly all from before 1976, on 2004-04-13. They carry `histAwd: "true"` and that day as their award date, and hold only a number, usually a title, awardee, state, amount, and start and expiration dates; type, person, directorate, division, and program are blank or the word `null`. `/v1/awards.json` takes `histAwd=false` (undocumented); `/v2/refine` answers any such name with zeros.
- **Old awards** are in ordinary searches too: of 4,516 awards with `symposium` in the title, 54 are dated before 1976.
- **Two keyword parameters.** `Keyword` searches title and abstract, or title alone with `AwardTitleOnly=true`. Lower-case `keyword` searches every field, contact details included, so the server uses it only for the fixed termination phrase. Sent together they are ANDed.
- **Errors arrive as HTTP 200** in `response.serviceNotification[]` as `{ notificationCode, notificationMessage }`. `AwardAPI-002` names a parameter NSF doesn't know; `AwardAPI-004` is a generic complaint about a value. Many malformed values, such as an ISO date, are ignored without notice, which is why the server validates every value itself.
- **`/v2/refine` never errors.** An unknown parameter makes every count zero, which looks like an empty match. Response keys: `inst.st_code`, `inst.ctry_code`, `org_code_dir`, `awd_istr_code`, `amd_amt`, each `[{ key, docCount }]`. The size bands in `amd_amt` are `1` up to $50,000, `2` to $100,000, `3` to $500,000, `4` to $1,000,000 (upper bounds inclusive), and `5` above that. A few awards have their state or country in lower case (`uk` 1, `us`), and some in US territories have a second state code; refine counts each form apart, and the client joins them.
- **Countries.** NSF's codes are FIPS 10-4, old ones included: `YO` Yugoslavia (128 awards), `CZ` Czechoslovakia (6), and for Germany `GM` (41), `GE` (14), and `BZ` (1). `countries.ts` holds the one name this server shows for each, its NSF codes, its ISO 3166 code, and other names people use. The FIPS and ISO pairs were checked against the GeoNames country table. Two codes in use have no name, `XU` and `UR`, with one award each (`UR` was the Soviet Union's, but its award is in Montevideo). Such a code is shown as sent where a code is expected (`by_country`) and is absent where a name is (records, SQL).
- **Awards without a country:** 111,831 of 651,398 have none, nearly all from before 1976. 277 of them started in 1976 or later, 227 expire in 1980 or later, and 1 is active. A filter by award type, person, program, directorate, division, program officer, ALN, UEI, or place of performance leaves them out too: 127 of 359,368 standard grants lack a country, 14 of 112,345 awards in one directorate, and 7 of 390,883 with a performance state.
- **US territories under a second state code.** NSF files 37 awards in US territories under the FIPS code in the awardee's state field: `GQ` 18 beside `GU` 57, `AQ` 10 beside `AS` 28, `RQ` 8 beside `PR` 1,422, `CQ` 1 beside `MP` 7, and `VQ` 0 beside `VI` 95. Two awards have `AQ` as their performance state, and one of them has district `AQ00`. The filters send both codes, and everything shown has the postal one. In the country field the same codes mean the territory as a country, and stay.
- **`&` and `and`:** NSF finds a name with one apart from the name with the other (awardees: `William & Mary` 302, `William and Mary` 751). Spaces around `&` make no difference (`Texas A&M` and `Texas A & M` find 6,007 each). `Texas A and M` and `AT and T` find none.
- **Lookups** return `[{ id, pgmEleName, pgmEleLongName }]` or `[{ id, pgmRefName, pgmRefLongName }]`, names padded with spaces. The long name is often blank or null, and sometimes says more than the short one. `/v2/pgmElesLookup` hard-caps at 300 rows regardless of `{size}`, whereas `/v2/pgmRefsLookup` honors `{size}` above 300 (`s*` returned 310). A bare `*` and a code both return nothing. `src/services/nsf/program-codes.ts` bundles a crawled copy of both tables (`PROGRAM_ELEMENT_NAMES`: 9,844 element codes; `PROGRAM_REFERENCE_NAMES`: 2,878 reference codes; refreshed by `scripts/refresh-program-codes.ts`) so code-to-name lookups take zero runtime requests.
- **Speed:** no compression and no field selection. One connection delivered 230 to 460 KB/s, and three in flight each kept that pace. A row averages 10 to 13 KB raw, so 25 rows take 1 to 2.5 s, but publications can carry one to 437 KB: 250 awards of the Long-Term Ecological Research program (`119500`) are 16 MB and took 36 s at the fast rate.
- **Downtime** is announced in the documentation, typically Friday 10 PM through Sunday noon.

### Award rows

All scalars are strings. Rows are parsed by a Zod object that names only the fields below; Zod strips the rest, so a field NSF adds stays out until it is mapped. A blank string is absent. "Always" means on every sampled row.

| Upstream fields | Presence | Becomes |
|:--|:--|:--|
| `id`, `activeAwd` | Always | `id`, `active` |
| `title`, `transType` | Blank type on historical awards, and now and then a blank title | `title`, `award_type` |
| `histAwd` | Always | Drops `award_date`, which is the day of the load |
| `abstractText` | Rare before 1990 | `abstract`, `abstract_snippet` |
| `awardeeName`, `awardeeCity`, `awardeeStateCode`, `ueiNumber`, `parentUeiNumber` | UEIs often blank; state blank on some foreign awardees; outside the United States NSF puts other text in either state code, such as `ILE-DE-FRANCE` | `awardee` |
| `awardeeCountryCode` | FIPS 10-4 code | `awardee.country`, by name; `awardee_country` in SQL; country counts when the server counts a district's awards itself |
| `awardeeAddress` | Blank for individuals, and for many organizations before about 2000 | Read only as present or blank, then discarded |
| `perfLocation`, `perfCity`, `perfStateCode`, `perfCountryCode`, `perfDistrictCode` | Name only on old rows; district can be a state code with no number | `performance_site` (name only in search rows and `awards_`; object in `nsf_get_awards`), plus `performance_state`, `performance_country` (by name), and `performance_district` in `awards_` |
| `pdPIName`, `piId`, `piLastName`, `pi[]`, `coPDPI[]` | Names blank on some old rows; `piId` absent on pre-1976 awards and some contracts and fellowships; `coPDPI` absent without co-investigators | `pi`, `pi_id`, `co_pis`, `former_investigators` |
| `poName` | Blank on some old rows | `program_officer` (in search rows, full records, and `awards_`) |
| `dirAbbr`, `orgCodeDir`, `orgLongName`, `divAbbr`, `orgCodeDiv`, `orgLongName2` | Always | `directorate`, `division`, `division_code`, breakdown labels |
| `managingPec`, `progEleCode`, `fundProgramName` | Always; 28% of rows list several elements, and `managingPec` is missing from the list on about 5% | `managing_program_code`, `managing_program_name` (unambiguous row name first, then `PROGRAM_ELEMENT_NAMES`), `program_element_codes`, `program_names` |
| `progRefCode`, `program`, `cfdaNumber` | Blank on old rows; comma lists | `program_reference_codes`, `program_reference_names`, `alns` |
| `fundsObligated[]`, `fundsObligatedAmt`, `estimatedTotalAmt` | Always; estimated total is `0` on some rows | see Money |
| `date`, `startDate`, `expDate`, `latestAmendmentDate` | Always, `MM/DD/YYYY`; `01/01/1900` where NSF has no date | `award_date`, `start_date`, `expiration_date`, `latest_amendment_date` in ISO |
| `jrnl[]`: `artTitl`, `auth`, `jrnlTitl`, `jrnlVol`, `jrnlYr`, `artPageNum`, `endPageNum`, `dgtlObjId`, `srceUri`, `parPblcId` | Absent without publications; every key optional | `publications`, `publication_count` |
| `projectOutComesReport` | Absent until the award ends | `project_outcomes`, `has_project_outcomes`, `project_outcomes_cut_by_nsf` |
| `awdSpAttnCode`, `awdSpAttnDesc` | Absent unless NSF marks the award | `terminated` (code `37`), `nsf_status_note` |

`publicationResearch[]` repeats `jrnl[]` and is ignored.

- **Required fields** are `id` and `activeAwd`. Any other field of an unexpected type, and a date in another format, is absent and logged with the field name and award number.
- **Entities and tags.** NSF passes on HTML. Every text field but the outcomes report is decoded where the row is read, before anything compares or masks it, so a name written with entities is still the same person and an address written with them is still masked. Decoding runs twice, because some text arrives escaped once more (`&amp;#8211;`), and counts only entities that end in `;`, so `A&M` and `R&D` stay. In an abstract `<br>` is a line break and other tags stay, because `<http://…>` and `<name@host>` occur. A publication's title, authors, and journal lose their tags; see Publication titles.
- **A date before 1950,** when NSF began, is absent in records, search rows, SQL, and `by_award_year`. NSF writes `01/01/1900` as the start of 177 awards, the expiration of 106, and the award date of 5; another 12 start dates and 37 expiration dates that old are slips (7421113 "expires" 1900-06-30). The filters still send whatever date the caller chose, so `start_date_to` finds those awards.
- **NSF cuts publication fields without a mark:** authors and title at 255 characters, pages at nine (`1277--129`), volume at seven. Their output descriptions say so. Of 59,416 publications, 3.9% of author lists and 3,308 page ranges are at the limit.
- **Runs of spaces** in names and titles become one space; NSF pads many of them. Its placeholders `DATA NOT AVAILABLE`, `name not available`, and `null` are absent.
- **Codes** are uppercased and deduplicated. NSF stores some program elements in both cases (`017y00`, `017Y00`) and matches either.
- **Code and name lists share an order, but names contain commas.** Names are returned as NSF's one string. A program name is paired with its code when a row lists that code alone, or when both lists have the same length: in 1,940 sampled rows with several programs and lists of one length, all 4,191 names that could be checked were right. No code had two names. When `managingPec` cannot be paired unambiguously from the row (including the ~5% of rows where it is missing from `progEleCode`), `managing_program_name` falls back to `PROGRAM_ELEMENT_NAMES`.
- **Links:** award page `https://www.nsf.gov/awardsearch/show-award/?AWD_ID=<id>`; free full text `https://par.nsf.gov/biblio/<parPblcId>`.
- **DOIs.** After entity decoding, `publication-identifiers.ts` splits `dgtlObjId` at a comma only when the next part starts a complete DOI. It skips punctuation, `doi` labels and resolver prefixes, takes the first token and lowercases it. It trims trailing periods, commas, semicolons, unmatched closing brackets and known tracking tails (`?ref=pdf`, `#sthash.<token>.dpuf`). An exact doubled DOI counts once. Internal punctuation and balanced brackets stay. A DOI starts with `10.`, four to nine digits and `/` followed by a suffix. The first safe DOI goes in `doi`, the rest in `additional_dois`, distinct and in source order. A correction can precede the paper. One citation still takes one row. Other nonempty identifiers, including ISSNs, go in `other_identifier`.

### Publication titles

`plain-text.ts` removes the tags publishers leave in titles. Of 66,739 distinct titles, 1,867 changed, and none lost a letter.

- **A tag** is one of 28 names found in NSF's titles, in any case. Any other `<…>` stays: `0.2<z<1.2`, `<RHO>`. `<b>`, `<i>`, and `<p>` are also letters in a comparison, so they count only when as many close as open. An HTML parser can't be used, because it reads `<z<1.2` as a tag and drops the rest of the title.
- **Tags are looked for between the two decodings,** so a title about HTML, sent as `The &amp;lt;sub&amp;gt; element`, reads `The <sub> element`.
- **Spaces.** NSF puts one space on each side of nearly every tag, whatever the publisher had, so what stands beside a gap decides whether it stays. Against the publisher's own title at Crossref, the rules give the same text for 457 of 489 titles; stripping tags alone gives 144. In the rest a space is left over, and no words are run together.
- **Powers.** `^` goes between a digit and a superscript with a digit in it: `10^19`, `Ru2^6+`. Without it 10¹⁹ reads as 1019.
- **MathML** is joined without spaces; what follows `<mprescripts/>` goes in front of its base (`51Fe`).
- **Cut titles.** From 250 characters as sent, an unfinished tag at the end is dropped, and a title that ends inside markup ends in `…`. A title cut in plain text can't be told from one of that length, so it has no mark.
- LaTeX between dollar signs is not converted.

## Shared Rules

### Money

The raw figure `fundsObligatedAmt` often keeps money NSF later took back; the fiscal-year lines don't. On 5% of awards the lines add to less, and on about 2% they add to more. On every award checked against USAspending, some of each kind, the smaller figure was right to within $1.

| Case | `obligated_amount` | Split by year |
|:--|:--|:--|
| No lines | raw figure | none; counted in `unallocated_amount` |
| Lines sum to the reported amount or less, or exceed it within rounding tolerance | sum of the lines | the lines |
| Sum exceeds the reported amount beyond rounding tolerance | reported amount | none, counted in `unallocated_amount` |

A line parses as `FY 2024 = $477,767.00`, with an optional minus sign on either side of `$`. Large awards store `fundsObligatedAmt` as a 32-bit float, so the tolerance scales with both the number of lines (`$1` per line) and `2^-24 * (|reported| + sum(|lines|))` (negative/de-obligation lines contributing `|amount|`). When a nonblank line or `fundsObligatedAmt` can't be read, that award's money is unknown, because skipping the bad part would make its figure quietly wrong. The one exception is a line whose year is before 1950, such as `FY 550` on 8920161: it is left out when the other lines add up to NSF's total within the same tolerance. Search and get then return the award without `obligated_amount` and with no fiscal-year split. Analysis leaves the award out of every figure and table and lists it in `unreadable_awards`, unless more than half are unreadable, which fails as `nsf_format_changed`. Every such award is named in a notice and logged by field name and number. Sums run in integer cents; outputs are dollars as numbers. `min_obligated`, `max_obligated`, and the size bands use NSF's raw figure.

### One Fiscal Year

NSF has no filter for the year of a commitment, so the awards that can have money in one are found by their dates. `fiscal_year` reads two sets that share no award, each boundary day belonging to its part at NSF (Nevada: 367 awards expire on or after 2024-10-01, 1,825 on or before 2024-09-30, 2,192 in all):

- Awards that expire on or after the first day of the year and start by the end of the seventh fiscal year after it, because money moves to a new award with its year, up to six years later in 22,597 yearly lines.
- Awards made on or after that day that NSF dates as expired before it. NSF dates some awards as expired before it paid them: 0842810, made 2008-08-21 and expired 2002-02-28, got $27,209 in fiscal 2008. All 106 awards dated as expired on `1900-01-01` were read, and their 34 nonzero lines from fiscal 1978 on are all in this part. It asks for `histAwd=false`, since NSF gives every award from before 1976 the award date 2004-04-13: without it the part has 10,000 or more awards for every year through fiscal 2004, and 1 to 40 with it.

The first year is 1978, the last the one in progress by the date in Washington, DC (`America/New_York`). An award whose lines for a year add up to zero is not counted in that year, in `by_obligation_year` of a whole-life analysis either; a negative net is counted. Date filters and `status` `active` or `expired` are refused beside `fiscal_year`, since each could leave out awards with money in the year, and `active` and `expired` compare the expiration date with today.

For a trend, set `expiration_date_from` to the first day of the first year and omit other dates and `status`. Use the first fiscal year that starts on or after that date, no earlier than fiscal 1980. Earlier rows undercount funding. Later years can still miss obligations recorded after expiration. The cutoff misses $27,209 on 0842810 in fiscal 2008 and $24,431 on 9112597 in fiscal 1991. `by_obligation_year` also excludes `unallocated_amount`. Use `fiscal_year` to include both sets for one year and report `unsplit_awards` separately. The year in progress can still change.

An award-date window misses long-running awards. In those cooperative agreements 5.6% of the money came more than six years after the award, so a window from six fiscal years earlier missed $188M of $1,092M in fiscal 2016 and $169M of $2,079M in fiscal 2025. Award 1755088 alone, made on 2018-09-19 and running to 2028-09-30, got $128.8M in fiscal 2025. For Colorado awardees in that year, measured 2026-12-22:

| Filter | Awards read | Fiscal 2025 |
|:--|--:|--:|
| `award_date_from` 2018-10-01 | 2,439 | $220,806,043 |
| `expiration_date_from` 2024-10-01 | 1,755 | $352,915,807 |

### People and Contact Details

- **Names stay.** Investigators, co-investigators, and program officers are the public record of a federal award. `pi[]` and `coPDPI[]` hold `Name email` in one string, and on many awards from before about 1995 a phone number or an old mailbox (`FAX: 206/555-0100`, `Bitnet:`, `J.DOE/OMNET`, `jdoe vax.example.edu`) instead of the address or before it: end the name there, and drop the word `null` NSF writes for a missing address. A name marked `(Former)` moves to `former_investigators` without the suffix, unless the same person is still on the award in the other role. A few old awards list a second current investigator in `pi[]`, who goes to `co_pis`.
- **Never declared in the row schema:** `piEmail`, `poEmail`, `poPhone`, `awardeePhone`, `awardeeZipCode`, `awardeeDistrict`, `awardeeDistrictCode`, `perfAddress`, `perfZipCode`, and publication author-ID codes.
- **An awardee is a person** (in practice a *fellow*, someone who receives a fellowship in their own name, or a traveler) when `ueiNumber` is blank and any of these holds: `transType` is `Fellowship Award`; `awardeeName` is `Individual Award` or `Travel Award`; `piLastName` appears as a whole word in `awardeeName`; or both `awardeeName` and `awardeeAddress` are blank. The surname test is skipped for a name that holds a word such as Inc, LLC, or University, because many a small firm is named for its investigator, and it reads `ø ł đ ı ß æ œ ð þ` as plain letters, so `Groß` matches `Gross`. A blank address alone proves nothing: of 1,440 awards without one that are not fellowships, nearly all of those with a real name went to organizations. Then `awardee.kind` is `person` and `awardee.city` is withheld. State stays, because state totals need it.
- **A person's performance site is often their home:** on 417 of 458 fellowships sampled, mostly from before 2012, it is the fellow, at the fellow's own city and district. So a person's `performance_site` never has a city or district. Its name, state, and country are returned only when `perfLocation` is a host institution: not one of NSF's placeholders (`Fellowships`, `Individual Award`, `Travel Award`), and not the person. It is the person when it holds only parts of the names in `awardeeName`, `pdPIName`, `piLastName`, and `pi[]`, in any order, with an initial for a part, or with one other word between the first and the last. In 2,169 captured awards to people the rule withholds none of 940 institutions. Of fellows who started since 2012, 719 of 804 have a host institution; from 2001 to 2011, 1 of 525.
- **What a filter can still show.** `performance_site` can match a fellow's own name, and `performance_country` can match a fellow without a host institution; such an award comes back without a `performance_site` and with `NULL` `performance_country` in SQL `awards_`, as one found by `awardee_name` or `person_last_name` does. `performance_site` is refused beside `performance_district`, like a person's name. A person's awardee country is shown, like the state; the site's country only with a host institution.
- **Masking.** Every free-text output (title, abstract, outcomes report, and in a publication the title, authors, journal, year, volume, pages, and `other_identifier`) has email addresses replaced by `[email withheld]` and phone numbers by `[phone withheld]`. Matching reads text as a person would: any white space is a space, any dash a hyphen, a full-width character its usual form, and invisible characters are skipped. Text that holds a tag or an entity is read twice, as it stands and as a browser would show it, so `ja<i>ne</i>@example.edu` and `jane&#64;example.edu` are found, and so is an address inside a tag. Email matching covers `[at]` and `(at)`, an apostrophe in the name, and `AT` and `DOT` in capitals when the last part is the ending of a domain (`jane AT example DOT edu`), so `STUDIES AT QUANTUM DOT INTERFACES` stays. Phone matching covers `+`-prefixed international numbers and US numbers with an area code in parentheses, two equal separators, or a space and then a hyphen. It also covers `206/555-0100`, `206 - 555 - 0100`, and `206-555 0100`, where both groups must start with 2 to 9, as in every US number, because grants and ranges are written the same way. It leaves DOIs, award numbers, page ranges before a year (`221-234 2014`), and a slash form inside a link alone. The cost of a search grows in step with the text. In an outcomes report, matching runs on decoded paragraph or table-row text before adding Markdown, carets or cell separators, so a tag inside an address can't hide it, nor can an entity escaped twice. A publication URL holding either is dropped, and each DOI is checked separately so a masked `other_identifier` can accompany a valid DOI. Snippets are cut after masking.
- **No route in.** There is no filter for city, ZIP, address, or awardee district. A string filter or `query` containing an email address or phone number, by the same matcher, is refused before any request (`unsupported_query` for `query`, `invalid_filter` for the rest), and the error does not repeat the value. The matcher reads the text after the character step of Query Grammar, so `₂₀₆-₅₅₅-₀₁₀₀` is refused; `query` is also checked as typed, because the refusal of a misplaced `NOT` quotes the caller's own characters.
- **`performance_district` never returns or counts people,** since it would list them by where they live. With it set, NSF is asked for the nine award types other than `Fellowship Award`. That leaves the few people who hold an award of another type (53 of 6,223 awards in one district), which NSF can't filter out, so the server does:
  - *Search, up to 250 matches:* the whole set is read, people are dropped, and `total`, `facets`, the page, and `next_offset` are worked out from the rest. A set holding one person answers exactly like an empty one, whatever other filters are sent.
  - *Search, more than 250 matches:* people are dropped from each page, and a notice says that `total` can still count a few. Comparing two such counts could show that one more award matches; nobody can be singled out by one call.
  - *Analysis:* people are dropped from every figure and table, and `cohort_total` and `awards_read` leave them out too. Until the last award is read the total is rounded up to the next 250.
  - `award_type` `Fellowship Award` and a person's name can't be sent beside a district (`invalid_filter`).
- **Logs and errors** carry award numbers, filter names, counts, and timings, never filter values, row values, request URLs, or response text. One message is an exception: the refusal of a misplaced `NOT` quotes the caller's own search words to show the fix, and the framework logs failure messages. Contact details are refused before it, so none can be quoted. SQL errors are the other exception: DuckDB quotes the statement, and for a failed cast one staged value, and without that a caller can't correct the SQL. Tables hold no contact details. A failed staging is logged without the engine's message. A log of fields that could not be read never names an award to a person by number, because the filters of a call can place its awards in a district. `ctx.log` also reaches the client. Two defaults would break this: `fetchWithTimeout` logs the first 500 bytes of a failed response, so every call passes `errorBodyLimit: 0`; and Node's `JSON.parse` message quotes the text around the fault, so a parse failure is thrown with neither that message nor its `cause`.

### Counts, Clamping, and Continuation

| Tool | Input | Default | Served cap | Why that cap |
|:--|:--|--:|--:|:--|
| `nsf_search_awards` | `limit` | 25 | 250 | 250 average rows take about 14 s at the slowest rate measured, and the heaviest 250 sampled took 36 s at the fastest; 500 could pass 50 s |
| `nsf_get_awards` | `ids` per call | — | 75 | 75 average awards take about 4 s; the heaviest 75 sampled are 12 MB, about 26 s at the fastest rate |
| `nsf_get_awards` | `publications_limit` | 100 | 250 | 100 citations on 1734006 are 79 KB and 250 are 180 KB, vs 399 KB for all 564 |
| `nsf_analyze_funding` | `top` | 10 | 500 | About 110 KB with every breakdown list full, and 119 KB more for `largest_awards` |
| `nsf_dataframe_query` | `limit` | 25 | 1,000 | 776 KB for full-width award rows |

The schema gives count inputs a minimum of 1 and no maximum (`publications_limit` and `publications_offset` omit schema defaults so the handler detects values sent without `publications` in `include`). `clampLimit({ tool, control, value, cap }, ctx)` returns `min(value, cap)`, writes one log line, and adds 1 to the counter `nsf.limit.clamped` with `{ tool, control }`. A notice names both numbers. With `NSF_CLAMP_LIMITS=false` the call fails with `limit_too_large` instead. `next_offset` is present only while more rows can be read, and counts rows received, so paging survives if NSF starts enforcing pages of 25.

### Output Surfaces

- `applied_filters` is a required enrichment field on the two filter tools: the filters as understood, after normalization, with resolved codes, the rewritten `query`, and applied defaults. The handler writes it as soon as the filters are normalized, before it asks for any award or branches, and an `enrichmentTrailer.render` lists it with values escaped, since the linter rejects an object field without one. Notices share one optional enrichment string, `notice`: fragments joined by a space.
- `format()` renders every output field. One-line upstream text goes through `escapeMarkdownInline`, links through `markdownLink`, images through `markdownImage`.
- An abstract renders in a fenced `text` block whose fence is longer than any backtick run inside it. The outcomes report is Markdown and renders as a block quote so its links and images work.
- An absent field is absent in `structuredContent`; `format()` leaves out its label, except `PI: not given` and `Awardee: not given`, which a kind follows.

### Service Errors

Thrown by the NSF client with `data: { reason }`. Search, get, and analysis each declare all five inline with `thrownBy: 'service'`, with recovery text that fits the tool.

| Reason | Code | Retryable | When |
|:--|:--|:--|:--|
| `nsf_unavailable` | `ServiceUnavailable` | yes | Network failure, HTTP error other than 429, or an HTML page; in analysis, also a page without awards where there must be some |
| `nsf_timeout` | `Timeout` | yes | NSF did not finish answering inside the call's time budget |
| `nsf_rate_limited` | `RateLimited` | yes | NSF answered 429, or this server's request queue is full |
| `nsf_rejected_request` | `ServiceUnavailable` | no | NSF answered with an error notification |
| `nsf_format_changed` | `SerializationError` | no | A response, or the money on more than half the awards in an analysis, did not have the expected shape |

HTTP 401 and 403 become `nsf_unavailable`, since `Forbidden` would read as the caller's credentials. For `AwardAPI-002` the message names the tool input behind the rejected parameter, or says that this server sends the parameter itself; for `AwardAPI-004` it says NSF did not name the value. Error data never includes the response body.

Every other failure is thrown by the handler with `throw ctx.fail(...)`. Filter normalization, the query rewrite, clamping, the cursor store, and canvas lookup return `{ reason, message, hint? }` on failure, and the handler throws it. SQL rejections are the exception: the framework throws them with its own hint, which is more specific than the declared recovery and replaces it.

## Award Filters

`nsf_search_awards` and `nsf_analyze_funding` take the same filters, defined once as `awardFilterShape`. All are optional and combine with AND. A blank string in any optional input, numbers, booleans, and lists included, is unset through `z.preprocess`, because form clients send one for what was left empty; strings are then trimmed, and blank array members are dropped. A lone string sent for a list, `ids` and `include` of `nsf_get_awards` too, is a list of one. `status` and `include_co_pi` have no schema default, so a resumed analysis can tell "not sent" from "sent"; the handler applies the default. "Same" means `/v2/refine` takes the `/v1` name.

| Input | Type and normalization | `/v1/awards.json` | `/v2/refine` |
|:--|:--|:--|:--|
| `query` | string; see Query Grammar | `Keyword` | same |
| `title_only` | boolean; needs `query` | `AwardTitleOnly=true` | same |
| `person_last_name` | string; one word (including internal apostrophes) is sent in double quotes with deduplicated typed, unaccented, and apostrophe-removed spellings (`"Muñoz Munoz"`, `"O'Brien OBrien"`), any other bare; see Investigator names | `pi.pi_last_name` | same |
| `person_first_name` | string, sent like `person_last_name`, except that an initial is sent bare; needs `person_last_name` | `pi.pi_frst_name` | same |
| `include_co_pi` | boolean, applied default true | `IncludeCoPI=true` | same |
| `program_officer` | string, accents and apostrophes as typed (NSF ignores periods in `poName`), single-comma `Last, First` flipped to `First Last` (except generational suffixes `Jr.`/`Sr.`/`II`–`V`), sent in double quotes; a last name alone also works | `poName` | `sign_blck_name` |
| `awardee_name` | string, accents and Hawaiian ʻokina removed, leading `The ` stripped (except `The College of New Jersey`), bundled official names rewritten, sent in double quotes; matches as a phrase of the recorded name | `awardeeName` | `organization` |
| `awardee_uei` | 12 ASCII letters or digits, uppercased | `ueiNumber` | `inst.org_uei_num` |
| `awardee_parent_uei` | 12 ASCII letters or digits, uppercased. Matches only a recorded `awardee.parent_uei` | `parentUeiNumber` | `inst.org_prnt_uei_num` |
| `awardee_country` | English name, or a two-letter code with one meaning; sent as all of the country's codes | `awardeeCountryCode`, comma list | `inst.ctry_code`, comma list |
| `awardee_states` | array of 2-letter codes; full state names accepted; a territory goes out under both of its codes | `awardeeStateCode`, comma list | `inst.st_code`, comma list |
| `performance_site` | string, accents and Hawaiian ʻokina removed, leading `The ` stripped (except `The College of New Jersey`), sent in double quotes; matches as a phrase of the recorded name | `perfLocation` | `perf_inst.perf_inst_name` |
| `performance_state` | 2-letter code or state name; a territory goes out under both of its codes | `perfStateCode`, comma list | `perf_inst.perf_st_code`, comma list |
| `performance_country` | English name, or a two-letter code with one meaning (US territories belong in `performance_state`); sent as all of the country's codes | `perfCountryCode`, comma list | `perf_inst.perf_ctry_code`, comma list |
| `performance_district` | `WA07`; `WA-07`, `WA-7`, and at-large `AK-AL` (`AK00`) normalize; `AS00` goes out as `AS00,AQ00` | `perfDistrictCode`, comma list | `perf_inst.perf_st_cong_dist`, comma list |
| `directorate` | abbreviation, name, or 8-digit code | `org_code_dir` | same |
| `division` | abbreviation, name, or 8-digit code | `org_code_div` | same |
| `programs` | array of names, acronyms, and codes; see Resolving programs | program elements: `ProgEleCode` comma-joined with `BooleanElement=Any`; reference codes: `ProgRefCode`, comma list | same |
| `aln` | `47.` and three digits | `cfdaNumber` | `cfda_num` |
| `award_type` | enum of NSF's ten names, any case | `awd_istr_code`, the code; one only. `transType` matches part of a name (`Contract` finds three types), so it is used only where a list is needed, to leave out fellowships in a district | same |
| `status` | `any`, `active`, `expired`, `terminated`; applied default `any` | `ActiveAwards=true`; `ExpiredAwards=true`; `keyword="Administratively Terminated Award"` | same |
| `min_obligated`, `max_obligated` | nonnegative integers, inclusive | `fundsObligatedAmtFrom`, `fundsObligatedAmtTo` | same |
| `award_date_from`, `award_date_to` | real calendar date `YYYY-MM-DD`, sent `MM/DD/YYYY` | `dateStart`, `dateEnd` | same |
| `start_date_from`, `start_date_to` | same | `startDateStart`, `startDateEnd` | same, and see Historical awards below |
| `expiration_date_from`, `expiration_date_to` | same | `expDateStart`, `expDateEnd` | same |

**Investigator names.** NSF finds every name that starts with a bare one: `Li` with `Wei` finds Wei Liu and Weilin Li. In double quotes it matches a whole word, which leaves those out and still finds a hyphenated name by either half (226 awards for `"Schultz"`, the 225 of everyone called Schultz and one with a double name, against 236 with Schultze and other longer names). Several quoted words each match alone (`"Van Dyke"` finds 1,536 awards, `Van Dyke` 14), and so do the halves of a hyphenated name, so only a single word is quoted. Single-word names match `/^[\p{L}\p{M}]+(?:'[\p{L}\p{M}]+)*$/u`, which includes internal apostrophes (`O'Brien`, `D'Arcy`, `D'Amário`). They go out in double quotes with deduplicated typed, unaccented, and apostrophe-removed spellings (`"Muñoz Munoz"` finds 92, which is 2 and 90; `"O'Brien OBrien"`; `"D'Amário D'Amario DAmário DAmario"`), so `O'Neil` no longer prefix-matches `O'Neill` (`OR` doesn't work, because NSF reads it as a surname). Names that are not a single word — several words, hyphens (`O'Brien-Smith`, `De L'Isle`), edge or doubled apostrophes, or periods (`St. John`, `S. Rao`) — and single-letter initials take one spelling and stay bare; `program_officer` with accents or apostrophes (`O'Hara`) likewise stays single-spelling. When such marks go out un-expanded, a notice says NSF records most names without accents and *some* names without apostrophes or periods. `program_officer` emits no period notice (`poName` ignores `.` on NSF: `"Eric C. Itsweire"` and `"Eric C Itsweire"` both match 1,399 awards), and single-letter `person_first_name` initials (`J.`, `É.`) emit no period notice because their trailing period is stripped when sent bare to find every name that starts with that letter. German `oe` is not tried in names, since Mueller is recorded as another name.

**Characters in names.** All name filters straighten apostrophes and normalize Unicode dashes (`\p{Pd}`) between letters to ASCII `-`. After accent folding, `awardee_name` and `performance_site` treat `ʻ`, `‘`, `'` and `’` between vowels as an ʻokina only in words made of Hawaiian letters (`aeiouhklmnpw`) ending in a vowel. This joins `Hawaiʻi`, `O'ahu` and `Kapi'olani` while keeping the apostrophes in `O'odham` and `Xi'an`. Outside those pairs, U+02BB is removed, as is a leading U+2018 before a vowel (`‘Iolani`). Other apostrophes stay, as in `Children‘s Hospital` and `O'Brien`. `applied_filters` shows the spelling after normalization, including removal of a leading `The ` and any institution alias. Program names are looked up without accents.

**Historical awards and award dates.** An award-date window that starts in 1976 or later and covers 2004-04-13 would catch every historical award by the day NSF loaded it, so the award route gets `histAwd=false`. Refine can't filter by that, so it gets a start date of 1976-01-01 or later instead, which leaves in only a few hundred late strays nationwide; where they matter the counts disagree and facets are dropped. A window that starts earlier and reaches that day keeps them, because they belong there. One that starts earlier and ends before that day misses them, and a notice says so and points to the start dates, unless another filter, such as an award type or a performance site, excludes those awards anyway.

**Countries.** A country code that means one country in NSF's list and another in ISO 3166 is refused, and so are an unknown country and a US territory, which belongs in `awardee_states` (for `awardee_country`) or `performance_state` (for `performance_country`). `performance_country` is in `LATER_ONLY` (excluding pre-1976 awards alongside `performance_state` and `performance_site`), and a non-US `performance_country` sent beside `performance_state` or `performance_district` produces an empty-result hint in `noMatchHints`, matching `awardee_country` beside `awardee_states`. `YO` and `CZ` have zero matches on `perfCountryCode`, so the pre-1976 missing-country and historical-country notices stay on `awardee_country` only. Measured coverage on `perfCountryCode` is sparse before 2000 (~132,800 of ~210,100 awards from 1976–1999 omit it, matching `performance_state`), versus ~99% coverage from 2000 on. The notice about awards without a country comes with `awardee_country` unless something already leaves them out: a start or award date from 1976-01-01, an expiration date from 1980-01-01, `status` `active` or `terminated`, or a filter by what those awards lack. For the countries that were part of Yugoslavia or Czechoslovakia, and for those two, a second notice names the other name when the dates can reach the awards filed under it. Awards under Yugoslavia started from 1967-06-30 to 1991-10-01 and expired by 1994-10-01; those under Czechoslovakia started from 1993-01-15 to 1993-06-01 and expired by 1996-06-01. NSF also has 117 awards from 1971 to 1993 under Bosnia and Herzegovina, Croatia, Serbia, and Slovenia, and one from 1993 under Czechia. With `fiscal_year`, both notices go by the first day of that year, as if it were `expiration_date_from`.

**Names of institutions.** Leading `The ` (case-insensitive, when non-empty text follows) is stripped from `awardee_name` and `performance_site`, except `The College of New Jersey` (whose shorter form mixes in Ramapo and Stockton) and bare `The`. After that, `awardee_name` rewrites exact whole-string matches for 21 large recipients whose official name misses NSF's recorded form (`OFFICIAL_AWARDEE_NAMES` in `src/services/nsf/award-filters.ts`: `Pennsylvania State University`, `University of Colorado Boulder`, `University of Illinois Urbana-Champaign`, `Rochester Institute of Technology`, `Stony Brook University`, `Georgia Institute of Technology`, `Purdue University West Lafayette`, `University of Washington Seattle`, `Virginia Tech`, `University at Buffalo`, `University of Illinois Chicago`, `University at Albany`, `City College of New York`, `Binghamton University`, `American Museum of Natural History`, `University Corporation for Atmospheric Research`, `St. Louis University`, `North Carolina A&T State University`, `University of Colorado Denver`, `CUNY Graduate Center`, `Florida A&M University`). `performance_site` keeps those names as typed (apart from leading `The `) because NSF files many sites under official names too, and emits a notice naming NSF's alternate form. Both filters share the notice about short forms and the one about `&` and `and` (`&` beside a single letter, as in `A&M` or `AT&T`, gets none, because NSF has no other form of it), and empty-result hints suggest trying the campus or city word alone.

**Award numbers in `query`.** A query that matches nothing and holds only award numbers that `nsf_get_awards` reads without doubt, quoted or not, gets a hint to call that tool in place of the hints about words. A link to an award page is refused, since its `?` would be a wildcard, and the message names that tool.

Award types and their codes: `Standard Grant` 0, `GAA` 1, `Continuing Grant` 2, `Cooperative Agreement` 3, `Interagency Agreement` 4, `Contract` 5, `Fixed Amount Award` 6, `Fellowship Award` 7, `Contract-BOA/Task Order` 9, `Contract Interagency Agreement` C.

`invalid_filter` covers a bad value, `title_only` without `query`, a first name without a last name, a person's name, `performance_site`, or `Fellowship Award` with `performance_district`, a refused country, `fiscal_year` beside a filter it can't join (see One Fiscal Year), and an inverted range. It is thrown before any award is asked for, and its message names the input and the accepted form.

**Size.** A text filter takes 300 characters, `query` 1,500 (as given and as written out for NSF), and a list 100 entries of 300 characters each. NSF's longest awardee name in the sampled rows has 63 and its longest program name 35, and there are fewer than 100 states and territories. The size is checked before anything else reads the value, and one that is too long is `invalid_filter`, or `unsupported_query` for `query`. No description states a limit, because no real value comes near one.

**Double quotes** are removed from every filter except `query`. A person's name goes out without them because NSF splits a quoted one into separate words: `"De La Cruz"` matched 1,271 awards and `De La Cruz` matched 9. One word is quoted on purpose; see Investigator names.

**Resolving organizations.** The list is `/v2/orgNames`, cached 24 hours over a bundled copy (retried hourly after a failure), plus a bundled supplement for codes seen on awards but missing from it: `01150000` and `01020000`, both OPP. A code ending `000000` is a directorate; any other is a division of the directorate with the same first two digits. A division whose third and fourth digits are 20 or higher was created in the 2026 reorganization.

| Input | Result |
|:--|:--|
| 8 digits | Used as sent; if unknown, a notice says NSF's list does not have it |
| Abbreviation with one code | That code |
| Abbreviation with an old and a 2026 code (AST, CBET, CHE, CMMI, ECCS, EEC, OAC, PHY) | The 2026 code, and a notice |
| Abbreviation with several codes and no 2026 one (OPP as a division) | `invalid_filter` listing the codes and names |
| Name, compared without `Directorate for`, `Division of`, `Office of`, a final `Section` or `Division`, case, or punctuation | As its abbreviation. When it fits divisions with different abbreviations (`Materials Research` is DMR and the 2026 MRS), `invalid_filter` lists them, since no notice would name the other |
| Directorate given as `division`, or the reverse | `invalid_filter` naming the right input |
| Bundled former abbreviation or official full name (when NSF's list has no match) | Resolves to the current successor code after checking `wrongLevel`, prepending `<FORMER> is now <CURRENT> <code>.` to the target code's existing notice (if any) |
| Unknown | `invalid_filter`, routed to `nsf_list_reference` |

An 11-entry bundled former-name map (`FORMER_NAMES` in `organizations.ts`) covers renamed directorates and divisions whose awards NSF moved under one successor code: `EHR` (`Education and Human Resources`) → `EDU 11000000`, `HRD` (`Human Resource Development`) → `EES 11060000`, `ACI` (`Advanced Cyberinfrastructure`) and `OCI` (`Office of Cyberinfrastructure`) → `OAC 05090000`, `ICER` (`Integrative and Collaborative Education and Research`) → `RISE 06010000`, `PLR` (`Polar Programs`) → `OPP 06090000`, `ATM` (`Atmospheric Sciences`) → `AGS 06020000`, `BES` (`Bioengineering and Environmental Systems`) and `CTS` (`Chemical and Transport Systems`) → `CBET 07020000`, `CMS` (`Civil and Mechanical Systems`) → `CMMI 07030000`, and `ESIE` (`Elementary, Secondary, and Informal Education`) → `DRL 11090000`. It runs only when NSF's list has no match, leaving `ORGANIZATION_ABBREVIATIONS` current-only (`award-numbers.ts` carries former prefixes, including `ESIE`, in `OTHER_NSF_LETTERS`). `IIP` (`07070000`) stays on NSF's list with leftover awards; its notice points callers to `TI 15030000` (SBIR, STTR, PFI, and I-Corps) and `EEC 07050000` (IUCRC `576100`) for the rest.

Awards still running at the 2026 reorganization moved to a new code, and most that had already ended kept the old one. So the notice for a pair names the other code, and the notice for any other pre-2026 division in a directorate that has 2026 ones lists that directorate's 2026 divisions. A 2026 division without a namesake, such as MMS, gets the mirror of that: it holds awards running at the reorganization, and the notice lists its directorate's older divisions, where most that had ended are. It names codes and doesn't pair the division with one of them, because NSF's list has no such link. `PPCP` and `IACP` are in directorates without older divisions, but those directorates carry the name of divisions elsewhere, so their notice names those: OPP `01020000`, `01150000`, `06090000` (10,528 awards against 6) and OIA `01060000` (1,870 against 3). `RIRI` has neither, and its notice sends the caller to a topic search. A directorate that shares its abbreviation or name with divisions outside it (`14000000`, `22000000`, `25000000`) names them too: `directorate: "OPP"` finds 3 awards, the three OPP divisions 10,528. `resolve` searches one code; a second call is the caller's decision. OPP divisions are an exception: polar programs sit under `06090000`, `01150000`, and `01020000`, with running awards in `01150000`, so the notice for one of them names the other two. A notice depends on the resolved code, so a code sent as such gets the same one as its abbreviation.

**Resolving programs.** NSF keeps two lists: *program elements*, six characters, the budget lines that fund awards, and *reference codes*, four characters, tags across programs. Callers don't have to know which one holds a name. `programs.ts` takes each entry in turn:

| Entry | Result |
|:--|:--|
| A bundled acronym or its full name, any case | Its code or codes, with no lookup (checked before raw codes so `GK12` hits `GK-12` `717900`) |
| Six letters and digits with a digit | Program element, used as sent |
| Four letters and digits with a digit | Reference code, used as sent |
| Anything else | Looked up on both lists by name |
| Four letters that fit no name, such as `SMET` | A reference code if one `rpp=0` count with it finds an award; otherwise unknown |

A lookup asks each list twice, for the name as given and with a trailing `*`, because `computational math` misses Computational Mathematics and `computational math*` finds it. Slashes and wildcards become spaces, the term is path-encoded, `{size}` is 3000, and rows merge by code. Four requests a name, one name at a time so a long list can't fill the request queue. Results are kept 24 hours for the last 500 names, by exact spelling except case, because NSF's lookup can miss one spelling and find another.

Names compare without case, accents, punctuation, or spacing, with `&` read as `and`. NSF's short and long name both count, and so does each half of a name whose prefix (`CPS-Cyber-Physical Systems`) or trailing acronym (`Artificial Intelligence (AI)`) abbreviates the rest. The prefix of `SaTC: STARSS` or `ADVANCE - FELLOWS` doesn't, because there it names a larger program. Then:

1. A reference code that is a matched program element without its final `00` is the same program's tag (`1271` beside `127100`), so it is set aside. The element is used, and the notice names the tag, because it marks a different set: 107 awards against 4,124.
2. One code whose whole name matches is used, whatever else matched in part. Without one, a single match is used, and a notice names it.
3. Several left is `ambiguous_program`, which lists them. None is `unknown_program`. The server never picks one of several.

`applied_filters.programs` lists each code used as `{ code, kind: 'program' | 'initiative', name? }`. Codes sent directly (6-character element codes, 4-character reference codes, and 4-letter fallback codes) look up their name in `PROGRAM_ELEMENT_NAMES` or `PROGRAM_REFERENCE_NAMES` with zero runtime requests; unknown codes stay unnamed. When a search or analysis with a raw code finds nothing, the empty-result hint notes that NSF matches nothing for an unknown or managing-only code.

**Bundled acronyms (26):** reference codes CAREER `1045`, REU `9250` and `9251` (sites and supplements), RUI `9229`, RAPID `7914`, EAGER `7916`, EPSCoR `9150`, Artificial Intelligence `075Z`, CRII `8228`, SGER `9237`, RCN `1664` (with a notice that `1664` covers Research Coordination Networks in biology — 251 of 480 awards with `RCN` in the title — and to search `RCN` in `query` with `title_only: true` for the rest); program elements LTER `119500` and `112600` (the older one, of 22 awards from before 1989), Graduate Research Fellowship (GRFP) `717200`, Major Research Instrumentation (MRI) `118900`, SBIR `537100` and `537300` and STTR `150500` and `159100` (phases I and II), ATE `741200`, MRSEC `173500`, LSAMP `913300`, SaTC `806000`, IGERT `133500`, HBCU-UP `159400`, CIF `779700`, CREST `913100`, TCUP `174400`, NEON `795900` (with a notice that `795900` covers research that uses NEON, not the observatory's own facility awards such as `2217817`, and to search `NEON` in `query` with `title_only: true` for the rest), GK-12 `717900` (including `GK12`). A bundled entry's notice is shown only when resolved by name or acronym, never when the code itself was sent. An acronym belongs here when NSF's lookup misses the program it stands for or buries it, and its code was read on award rows. `LTER` finds five codes, among them the older one but not the current one; `SBIR` finds 25; `ATE` finds one, the program's line for preliminary proposals, which would have been used without a question.

## Query Grammar

NSF's own rules, measured: a space means OR; `AND` binds tighter than `OR`; trailing `NOT` terms exclude from the whole result; `NOT` anywhere else gives wrong counts; parentheses are ignored; an unquoted hyphen or slash splits a word into ORed parts; a quoted hyphenated word matches as the phrase; an unbalanced quote matches nothing. NSF drops a small digit and splits the word there (`CO₂` 24,845 = `CO`; `CO2` 5,188), has no term for full-width letters, a quoted trademark sign, or a fraction sign on its own (`ＤＮＡ`, `"Java™"`, `½ AND inch` all 0), and compares accents and apostrophes exactly. A straight `'`, `’`, `‘`, and `ʻ` stay part of a word; `´`, `` ` ``, and `′` split it. `query-grammar.ts` is a pure function that parses the input with ordinary Boolean meaning and emits an NSF query that means the same and also asks for other spellings of its words (`spellings.ts`), or refuses. A prototype of the Boolean rules matched NSF's measured semantics on all of 12,000 random queries it accepted.

```text
or    := and ( "OR" and )*
and   := unary ( ("AND" | "and")* unary )*
unary := "NOT" unary | "(" or ")" | "phrase" | word
```

1. **Characters,** token by token. Small digits become ordinary ones, except directly after an ordinary digit: `CO₂` → `CO2`, `²³⁸U` → `238U`, `Ca²⁺` → `"Ca2⁺"`, `10⁶` stays. A letter or number whose NFKC form is only letters and digits takes that form (`ＤＮＡ`, `scientiﬁc`, `Ⅳ`); `µ` stays. `™`, `®`, and `©` are removed, and separate accents are composed. Everything else stays as typed, full-width quotes and parentheses included, though a full-width `ＯＲ`, `ＡＮＤ`, or `ＮＯＴ` does become an operator.
2. **Words.** Curly double quotes become straight ones. A trailing `?` attached directly after `"` or `)` (`"dark matter"?`, `(dark matter)?`) or at the end of a punctuated token (`self-assembly?`, `Alzheimer's?`, `U.S.?`, `TGF-β?`) is removed with a notice; spaced `?` (`coral ?`, `"dark matter" ?`) and mid-word wildcards in punctuated tokens (`wom?n-owned`, `wom?n-owned?`) remain refused. A word of only letters, digits, `*`, and `?` passes through. Any other word is wrapped in double quotes. A token with no letter or digit is dropped. A fraction sign or the like is dropped where another word stands beside it (`½ inch` sends `inch`); beside `OR` or after `NOT` it takes nothing away and stays. A query of nothing else, a lone wildcard, and an operator with a term missing are refused. Consecutive conjunctions stand for a single `AND`. Check both sides within the same branch after discarding punctuation. `ice AND ... snow` has two terms, but `ice AND ...` and `ice NOT AND snow` fail as `unsupported_query`. Quote `"and"` to search for the word.
3. **Expand** to alternatives of ANDed terms, pushing `NOT` inward. `(a OR b) c` becomes `a c OR b c`.
4. **Check.** Every alternative needs a positive term, and all must exclude the same terms, because NSF can only exclude from the whole result. The refusal shows the query to send instead.
5. **Spellings.** Each term is also asked for in its other spellings. A bare searched word ending in `?` (`matter?`, `gene?`) also adds the plain word without `?` as a ranked spelling fallback (never under `NOT`, so `coral NOT matter?` and `matter? NOT matter` stay as typed) with a notice. The query has been checked as written, so spellings never cause a refusal.
6. **Emit** each alternative joined with ` AND `, alternatives joined with ` OR `, then each excluded term as ` NOT term`. At most 32 alternatives and 1,500 characters.

| Term | Also asked for |
|:--|:--|
| `Schrödinger` | `Schrodinger`, `Schroedinger` (`ä`, `ö`, `ü` also as `ae`, `oe`, `ue`) |
| `Łojasiewicz` | `Lojasiewicz` (letters Unicode doesn't split: ø ł đ ı ß æ œ ð þ) |
| `Alzheimer's` or `Alzheimer’s` | the other of the two, and `"Alzheimer s"` |
| `Hawaiʻi`, `Oʻahu`, `Kauaʻi`, `Hawaiʻi*` | joined without ʻokina (`Hawaii`, `Oahu`, `Kauai`, `Hawaii*`), plus apostrophe variants |
| `scientiﬁc` with a ligature | sent as `scientific`, and also as typed |
| `µm`, either micro sign | the other one |
| `matter?` (searched only) | `matter` (ranked spelling fallback) |

- A phrase is spelled one way throughout: `"Erdős Rényi"` is also asked for as `"Erdos Renyi"`, never mixed.
- Only Latin letters lose marks; `й` and `한국` are unchanged.
- A word of one letter keeps its accent: `Å AND resolution` finds 21 awards and `A AND resolution` 25,986.
- Under `NOT`, every spelling is left out except one the query itself asks for, as a word, inside a phrase, or by a wildcard: `resume NOT résumé`, `"resume writing" NOT résumé`, and `resum* NOT résumé` are sent as written. A spelling the query leaves out is not searched: `Hölder NOT holder` sends `Hölder OR Hoelder NOT holder`.
- Spellings are added in rounds, the likeliest of every term first (plain letters), while the query stays within its limits. A notice names those left out, and others say when small digits were rewritten or stayed after a number.

| Input | Sent |
|:--|:--|
| `coral reef bleaching` | `coral AND reef AND bleaching` |
| `("machine learning" OR "deep learning") climate` | `"machine learning" AND climate OR "deep learning" AND climate` |
| `quantum NOT computing sensing` | `quantum AND sensing NOT computing` |
| `(climate OR ocean) NOT policy` | `climate OR ocean NOT policy` |
| `machine-learning` | `"machine-learning"` |
| `(CO₂ OR methane) soil` | `CO2 AND soil OR methane AND soil` |
| `Schrödinger` | `Schrödinger OR Schrodinger OR Schroedinger` |
| `cancer NOT Schrödinger` | `cancer NOT Schrödinger NOT Schrodinger NOT Schroedinger` |
| `Alzheimer’s` | `"Alzheimer’s" OR "Alzheimer's" OR "Alzheimer s"` |
| `climate OR ocean NOT policy` | refused: `NOT` covers one alternative only |
| `nano-*`, `-computing`, `"open quote`, `NOT policy`, `(a OR b` | refused: wildcard in a split word; leading hyphen; unbalanced quote; nothing to include; unbalanced parenthesis |

A lower-case `or` or `not` is searched as a word, with a notice. A lower-case `and` is read as the operator.

## Tools — detail

### `nsf_search_awards`

**Upstream.** `/v1/awards.json` with `rpp = min(limit, 10000 - offset)`; when `offset >= 10000` it sends `offset=0&rpp=0` for the count and returns no rows, so no request can cross the wall. `/v2/refine` runs in parallel when `facets` is set, and afterwards when `totalCount` is 10,000, to get the real total.

**Checking refine.** Let S be the sum of the size bands. Below 10,000, facets are used only when S equals `totalCount`, or is within 1% of it past 3,000, where NSF's own total drifts. At 10,000, S replaces the total when S is at least 10,000. Otherwise facets are dropped and `total_is_lower_bound` stays true. Country keys are FIPS 10-4 codes, not ISO ones (`BD` is Bermuda, `AU` Austria), so labels come from `countries.ts`, and the output tells the caller to send the label, not the key, as `awardee_country`. NSF leaves an award without a code out of that category, so the difference from S goes under an empty key, labeled `Not given`. State and country keys are merged in upper case, since a few awards carry theirs in lower case, and the second code of a US territory is counted under its postal code. With `performance_district`, refine is asked twice, for every match and for the fellowships alone, and the second is subtracted, because it can't exclude a type.

**Award rows.** Search shows `reported_obligated` only when both amounts are readable and differ in cents, in either direction. Filters and size facets use the reported figure, so 1914552 matches $907,462 even though its net is $0. Full records and SQL retain the reported figure whenever available. Search and detail expose the recorded `awardee.parent_uei`. The parent and direct UEI filters intersect, even when the two IDs coincide. `by_awardee` still groups recipients separately.

**Notices** say what a caller could otherwise misread: an empty result (one line for each filter that often causes it, including campus/city hints for institutions, last-name-only hints for multi-word `program_officer`, unknown or managing-only raw program codes, lookup-resolved codes that match nothing such as `BII` or `CNS` — directing callers to search the name in `query` with `title_only: true` and copy codes from matching awards — non-US `performance_country` paired with `performance_state` or `performance_district`, and inactive assistance listings), a page past the last match or past row 10,000, `newest` pages that can repeat or miss an award, a name that can mix people (pointing to `pi_id` for comparing lead investigators), a program matched on part of its name, carrying a bundled scope notice (`NEON`, `RCN`), or also used as a tag, money that could not be read, an awardee or site named by a short form that other organizations can match or with `&` or `and`, a `performance_site` matching one of the bundled official institution names (naming NSF's alternate form), fellows a site filter can't find, awards a country filter can't find, a name searched in one spelling, how to get past 10,000 matches, characters NSF ignores in `query` (`+`, `#`, and wildcards inside quotes), trailing `?` rewrites, and counts that were dropped.

**Errors:** the service errors, plus `invalid_filter`, `unsupported_query`, `unknown_program`, `ambiguous_program`, `program_lookup_unavailable` (retryable), and `limit_too_large`. The program errors name an entry by its place in `programs`, not by its text. `ambiguous_program` puts every candidate's code, name, and kind in the message and in `data.candidates` in the same order.

**Size:** 27 KB structured and 24 KB text at 25; 270 KB and 232 KB at 250.

### `nsf_get_awards`

`ids` takes award numbers as papers print them, read by `award-numbers.ts`. An entry is read only when nothing in it is left unexplained; otherwise the whole entry goes to `not_found` once, trimmed but otherwise as sent, as `not_an_award_number`. `estimated_total` is absent when NSF gives 0.

- **Characters.** Any dash is a hyphen, full-width characters are read as usual ones, invisible characters are skipped, and case doesn't matter. Superscript digits are not digits, since a footnote mark after a number would become part of it.
- **Number.** Seven digits, the older form with one letter in the third or fourth place (`64E5091`, `000C055`), or two digits, a hyphen, and five (`09-06392` is 0906392). Five or six digits get zeros in front, in an entry with one number only.
- **Before it.** `NSF`, `US`, `National Science Foundation`, `Award`, `Grant`, `Contract`, `Cooperative Agreement`, `No`, `Number`, `ID`, `AWD`, their plurals, and NSF's own letters in any combination, joined or not, with `# . : ( ) [ ] -` and spaces. NSF's letters are the abbreviations in the bundled organization list and a fixed list of renamed divisions and programs. Other letters are read only alone: one run of two to five, set off by a space or hyphen.
- **Several numbers** are split at commas, semicolons, `&`, `/`, `and`, spaces, and line breaks. A hyphen between two numbers on one line is a range, and is refused.
- **Links** to `nsf.gov/…?AWD_ID=` and `api.nsf.gov/services/v1/awards/<number>`, with `.json`, `.xml`, or `/projectoutcomes`. An `nsf.gov` award link at the start of an entry can be followed by any text. If that text holds another number that could be an award, only the linked award is read, and the notice says so: a refusal would lose the award over a ZIP code.
- **USAspending** `ASST_NON_1420634_049`.

Of 7,695 award numbers that publishers deposited as NSF's, 7,031 are read. The cap of 75 counts numbers, and each award comes back once, in the place it was first sent.

**Doubtful readings** are returned and named in the notice (`Check that these are the awards you meant: DGE-114747 read as 0114747 (EES).`): zeros added, letters that are not NSF's, and `OPP` or `RI` joined to seven digits. The award's division follows when the letters sent are on the organization list and are neither its division nor its directorate; it comes from the row NSF returned, so no request is made for it. Only awards that were found are named. The text is built from known letters, digits, and punctuation; from a link only the number is repeated.

**Order of notices:** clamped or ignored publication-paging inputs, numbers not read yet, doubtful readings, links with other numbers behind them, unreadable entries, numbers that match no award, then what `include` and the money figures need.

**Upstream.** One `/v1/awards.json?id=…&rpp=<count>`, skipped when no id is valid. If NSF returns fewer rows than its own `totalCount`, as it would with pages of 25 enforced, the numbers it left out go to `deferred_ids` with a notice, never to `not_found`.

**Outcomes reports** arrive as HTML from a rich-text editor. `html-to-markdown.ts` walks it with `htmlparser2`: paragraphs, line breaks, lists, bold, italic, links, and images become Markdown; `h1` to `h6` become bold lines; `sub` and `sup` keep their text. A `sup` containing a digit immediately after a digit in the same line and cell gets a caret (`10^30`, `CO3^2-`). The caret preserves position even on a footnote. Comments, `style`, `script`, and `xml` subtrees are dropped. NSF's photo gallery is an `<a original="…-800width.jpg"><img></a>` per image: emit one image with the `original` URL and drop the `photoCount` counter. Relative URLs resolve against `https://www.nsf.gov`, which redirects image paths to `https://porresources.research.gov`. NSF cuts reports in two ways: older reports last changed before mid-2016 at 4,000 characters of HTML ending in `...` (961 of 5,668 sampled), and reports with pasted base64 images at 500,000 characters mid-`<img>` tag without `...`. A whole report ends with NSF's own line, `Last Modified: MM/DD/YYYY`, so a report without that line that is either at least 500,000 characters or at least 4,000 characters ending in `...` lost text. It has `project_outcomes_cut_by_nsf: true` and a heading that says so; the field is absent otherwise, also when the report was not asked for. Partial cuts emit the cut-off notice; reports cut before any text (only Word markup or an opening base64 image) keep `has_project_outcomes: false` and `project_outcomes` absent, suppress the no-report notice, and emit a separate notice saying NSF has a report whose API returns no text (multi-award calls with both kinds emit both notices). `mailto:` and `tel:` links, and any link whose URL holds an email address or phone number, keep only their text.

**Outcomes tables.** One column stays prose. If each row has the same number of cells (at least two) and there are no row spans, lists or nested tables, the first row becomes a Markdown header. Count actual cells, ignoring `colspan`, because rows can span columns differently. Preserve empty cells, escape pipes and flatten breaks within a cell. Other tables use a hard break after each row and a pipe between cells. Mask across cells before inserting separators.

Text of the report never acts as markup. Each stretch of one format is escaped by itself, and the finished line is checked where stretches meet, so `&lt;<b>/p&gt;</b>` stays text, as do an entity, a list number, and an image divided the same way.

Work and output grow in step with the report, whatever its markup. Four limits see to that, all above what real reports reach (two list levels and 22 open elements in the 707 sampled):

| What | Limit | Past it |
|:--|:--|:--|
| Lists inside lists | 10 levels | An item keeps its marker and lines up with the tenth level |
| Lines of one link | 10 | The text stays, without the link |
| Images in one gallery link | 1 | An image has its own address |
| Elements open at once | 256 | The text stays, without the format or link of the deeper elements |

`has_project_outcomes` reads a report only up to its first text or image, by the same rules as the conversion, so the two always agree.

**Publications paging.** When `publications` is in `include`, each award's citations are sliced in NSF's order from `publications_offset` (applied default `0`) up to `publications_limit` (applied default `100`, served cap `250` via `clampLimit`). `publication_count` stays the total; awards with more citations set `publications_next_offset` (rendered in `content[]` beside the slice count) and are named in a continuation notice. An offset past an award's citations returns `publications: []` with a notice (0-citation sets keep the no-publications notice). When `publications` is omitted from `include`, sent `publications_offset`/`publications_limit` values are ignored without clamping and noted.

**Errors:** the service errors, plus `limit_too_large` when `NSF_CLAMP_LIMITS=false` and `publications_limit` exceeds 250 while `publications` is included. An unknown number is a result, never an error.

**Size per award, structured / text:** 4.1 / 3.9 KB; 5.8 / 5.4 with publications; 7.4 / 7.2 with outcomes; 9.1 / 8.7 with both. At 75 with both: 685 / 654 KB typical (before publication paging, the heaviest 75 sampled reached ~7 MB with lists up to 716 entries; paging now slices each award at 100 by default and 250 at most).

### `nsf_analyze_funding`

Totals, both year lists, `by_directorate`, and `by_award_type` are always whole. `by_division`, `by_program`, `by_awardee`, `by_state`, and `largest_awards` are cut to `top` and paged with `top_offset` and the cursor, so a set of more than `top` awards always has a cursor. Groups are sorted by amount, then key.

- For whole lives, `by_obligation_year` plus `unallocated_amount` equals `obligated_total`. With `fiscal_year`, `by_obligation_year` has one row equal to `obligated_total`, or none, `unallocated_amount` is absent, and `unsplit_awards` holds the awards with no yearly split.
- `largest_awards` is `{ award_count, rows }`, by amount, then award number, 500 at most, with no `awardee` for a person and nobody in a district.
- `by_program` groups by managing program, so each dollar counts once; its label comes from a cohort row that lists that code alone, or from one whose code and name lists have the same length, falling back to `PROGRAM_ELEMENT_NAMES`, otherwise it is absent.
- `by_awardee` keys on UEI, or on the name without one. A totaled organization without a UEI joins a UEI row when `state` is present, `(name.toLowerCase(), state)` matches exactly one UEI in the totaled set (across any name that UEI carries in the set), and countries do not conflict (absent country on either side does not conflict). A joined UEI row can therefore hold more awards than filtering by `awardee_uei` returns. Awardees who are people are one group, key `individuals`, label `Awards to individuals`.
- `collaborative_awards` counts totaled awards whose title carries an NSF collaborative marker (`Collaborative Research`, `Collaborative Proposal`, `Collaborative Project`, `Collaborative Research Proposal`, or `Collaborative Research Project` followed by `:` or a dash, or bare `Collaborative` followed by `:`, `–`, `—`, or ` - `, case-insensitively, linear-time). A finished analysis includes the count even at zero. At two or more, a notice explains that projects are fewer than awards if the set includes partners on the same project. Each award carries its own share. A title marker alone cannot establish that a partner is present.
- A label comes from the newest award of the group, because NSF keeps old names: one university's older awards say `Cornell Univ - State: AWDS MADE PRIOR MAY 2010`. Award types, and awardees keyed by name, have no label, since the key says it. Awards without a code or name share the empty key, labeled `Not given`.
- `by_state` is the awardee's state. A blank `fundsObligatedAmt` without lines counts as an award with no money. `median_obligated` is absent when no award is totaled.

**Notices** cover what the figures alone would hide: how far an unfinished read got, a set NSF did not finish counting in time (`cohort_total` is then 10,000 and `awards_read` 0), money without a year, the year in progress, size filters that compare whole-life amounts, no money in the year, the need to filter the obligations table by year, date filters (the totals are whole-life money, and yearly coverage depends on the filter, as described in One Fiscal Year), awards a program only co-funds, awards without a date, awards left out because their money could not be read, collaborative titles, a count that moved during the read, cut lists, and where the SQL tables are or why there are none. The table notices, canvas off included, need at least one totaled award, since no tables are made for none. No matches is a result: zero totals and `complete: true`.

**Errors:** the service errors, the filter and program errors and `limit_too_large` as in search, plus `no_filter`, `cohort_too_large`, `cursor_not_found`, `cursor_mismatch`, `canvas_unavailable`, and `canvas_not_found`. `invalid_filter` also covers a `fiscal_year` outside its years or beside a date filter or `status` `active` or `expired`. When `/v2/refine` answers with more than 25,000 and the matches span several directorates, `cohort_too_large` replaces its hint with the real total and the count for each directorate, so the caller can see where to split. For whole lives it suggests start dates first, since every award has one at NSF, and says that only a part without `start_date_from` holds the 177 filed under 1900-01-01; with `fiscal_year` it never advises start dates. Without the counts, the set is refused as soon as its counted windows hold more than 25,000, a window at NSF's 10,000 counting as 10,000, and the hint is the general one. A single day with 10,000 awards or more is refused too, with advice to narrow by directorate or state.

**Size:** 92 to 112 bytes a breakdown row structured, 57 to 79 as text; about 6 KB at the default and 110 KB with every breakdown list at 500. `largest_awards` is 2.3 KB structured and 1.8 KB text for 10 rows, and 119 KB and 90 KB for 500.

### `nsf_dataframe_describe`

Each table comes with its columns, row count, and the filters and totals of the cohort behind it. After a `fiscal_year` analysis that record names the year and `obligated_total` is that year's; the tables hold the awards with money in the year, with every year in `obligations_`. `type` is the engine's own type name.

| `awards_<suffix>` column (33 total) | Type | Notes |
|:--|:--|:--|
| `id`, `title`, `pi`, `pi_id`, `awardee`, `awardee_kind`, `awardee_uei`, `awardee_parent_uei` | VARCHAR | `pi_id` is NSF's nine-digit lead-investigator ID (`NULL` when absent). Only organizations have UEIs. The parent is `NULL` when NSF leaves it out. |
| `awardee_state`, `awardee_country`, `performance_site`, `performance_state`, `performance_country`, `performance_district` | VARCHAR | the person rule applies (`performance_site` is only a host institution name, `NULL` for a fellow's own name/placeholder, and `performance_country` is likewise `NULL` for a fellow without a host institution); no city is staged; `awardee_country` and `performance_country` are names, one for all of a country's codes, `NULL` when NSF has none or its code has no name |
| `directorate`, `division`, `division_code`, `managing_program_code`, `managing_program_name`, `program_names`, `program_officer` | VARCHAR | `managing_program_name` uses the same label as `by_program` (unambiguous row name first, then `PROGRAM_ELEMENT_NAMES`) |
| `program_element_codes`, `program_reference_codes` | VARCHAR | comma-joined, no spaces; test with `list_contains(string_split(program_reference_codes, ','), '1045')` |
| `award_type` | VARCHAR | |
| `award_date`, `start_date`, `expiration_date` | DATE | |
| `award_fiscal_year` | INTEGER | |
| `active`, `terminated` | BOOLEAN | |
| `obligated_amount`, `reported_obligated`, `estimated_total` | DOUBLE | `NULL` where NSF gives no figure, although the median in the analysis counts such an award as 0 |

`obligations_<suffix>`: `award_id` VARCHAR, `fiscal_year` INTEGER, `amount` DOUBLE, without the awards whose money has no yearly split. Schemas are passed explicitly, since type inference would misread leading nulls. Abstracts and contact details are never staged.

**Errors:** `canvas_not_found`. **Size:** an estimated 2 KB per analysis.

### `nsf_dataframe_query`

`offset` reaches as far as `CANVAS_DEFAULT_ROW_LIMIT` (10,000). `BIGINT` and `DECIMAL` values are strings, as the framework returns them. A repeated column name gets a number (`id`, `id:1`); names that still clash fail as `invalid_sql` instead of losing a value.

**A query runs in three steps,** in `services/cohort/caller-sql.ts`, each through the framework's read-only checks:

| # | Statement | Why |
|:--|:--|:--|
| 1 | `SELECT json_serialize_sql('<sql>')` | DuckDB's own parse names every function the SQL calls, however it is quoted, qualified, or nested, and never takes a string, a comment, or an alias for a call. Anything but one SELECT goes to the framework as it is, for its refusal |
| 2 | `DESCRIBE <sql>` | The names and number of the columns, before any row is computed. Errors in the SQL surface here |
| 3 | A SELECT around `query('<sql>')` with `LIMIT` and `OFFSET` and positional column aliases | One extra row reveals whether the result continues. The aliases keep duplicate column names distinct. Page size follows the requested row count even for long strings and nested values |

**Limits:**

- 20,000 characters of SQL, enough for a list of 1,900 award numbers.
- 500 columns. DuckDB takes seconds to plan a page of 1,000.
- No function that makes a long value or many rows from a count (`repeat`, `lpad`, `rpad`, `list_resize`, `array_resize`, `bitstring`, `bitstring_agg`, `json_pretty`, `repeat_row`, `histogram_values`, and `histogram` in place of a table), reduces a list with a lambda (`list_reduce` and its aliases), waits (`sleep_ms`, `pg_sleep`), or runs what a string holds (`query`, `json_serialize_plan`, `json_execute_serialized_sql`, `list_aggregate` and its aliases). DuckDB computes calls on constants while it prepares a statement, when neither the time limit nor a cancelled call can stop it, so they are refused after step 1. `range` and `generate_series` work only in place of a table, where DuckDB makes the rows a batch at a time while the statement runs. `format` and `printf` stay for amounts, with a pattern written out as one string and no width over 9,999.
- Two queries at a time across all callers, each for 30 s at most. Each holds one of Node's four worker threads, which DNS lookups and the staging of tables need too. Eight more wait up to 20 s in the order they came. DuckDB heeds an interrupt only between steps, so a query can outlast its 30 s: its caller is answered on time, and its turn stays taken until the engine is done.

**Errors.** `sql_busy` signals a full queue or an expired wait. `cancelled` asks for a smaller query. `result_too_large` means the projection exceeds 500 columns. DuckDB can return `query_out_of_memory` when the canvas cannot fit the query. Filter first or project fewer columns. Concurrent queries share that memory.

`format()` gives a Markdown table, or JSON in a fence when any value holds a line break. **Size** for full-width award rows: 20 KB structured and 10 KB text at 25; 776 KB and 395 KB at 1,000.

### `nsf_dataframe_drop`

An absent table gives `dropped: false`. An unknown canvas is `canvas_not_found`.

### `nsf_list_reference`

Entries are always returned whole. For organizations `value` is the code, `name` is `MMS: Mathematical Science Section`, `details` is `directorate` or `division`, the filter that takes the code, followed on current successor entries by any former abbreviations and official names that resolve to it (`; formerly EHR (Education and Human Resources)`), and `directorate` is the parent's abbreviation. The National Science Board and the Office of Inspector General are divisions without a parent, so its absence does not mark a directorate. `contains` matches lower-cased words against every field of the complete list (including those former names in `details`), with `&` read as `and` and commas ignored, because NSF's list writes `Information & Intelligent Systems` and `Social, Behavioral and Economic Sciences`; accents are ignored too. Paired outer quotes are stripped and dashes between words act like spaces. Literal searches such as `-`, `nano-*` and `-computing` retain their punctuation. A notice says when the bundled copy was served.

Assistance listings carry SAM.gov's titles as of December 2026, which lists 47.080, 47.081, and 47.082 as inactive. Those three match zero awards in NSF because NSF files older awards under current listings while USAspending keeps the original number; for `47.082` (Recovery Act) awards, both `nsf_list_reference` and empty-result `noMatchHints` direct callers to send `6890` in `programs`. `query_syntax` runs its examples through `rewriteQuery()`, so it can't drift from what the filter does.

**Errors.** `invalid_filter` for a nonblank `contains` that leaves no terms, before any organization lookup. Omit it to list the whole topic. A failed organization fetch falls back to the last list read or the bundled copy. **Size** is 15 KB for organizations and under 5 KB for the rest.

## Funding Cohorts

One path serves every installation: read all matching awards into memory, compute the breakdowns there, then stage tables if a canvas exists. `nsf_analyze_funding` in order:

| # | Step | Notes |
|:--|:--|:--|
| 1 | Validate filters or load the cursor; check `canvas_id` | No award request yet |
| 2 | Count with `rpp=0` | First call only; with `fiscal_year`, its two sets side by side, and the first once more when only the second has awards, since NSF can count 0 when it fails. Zero ends the call. At 10,000 or more `/v2/refine` gives the real total, and one over 25,000 is `cohort_too_large` |
| | Find the windows of a set of 10,000 or more | Halve by start date, two counts side by side, until each has at most 9,500 awards; join neighbors that stay within 9,500. What was counted is kept behind the cursor |
| 3 | Read pages under `sortKey=awardNumber`, three at a time | Each page's rows are reduced to cohort rows at once and the raw page dropped |
| 4 | If ranges remain, return `complete: false` | |
| 5 | Compute every breakdown | In memory, whole lists |
| 6 | Stage both tables, record the cohort in `ctx.state` | Canvas on only; failure becomes a notice |

**Windows** (`start-windows.ts`). NSF serves 10,000 awards of one query, so a larger set is cut into windows of start dates. The first window has no first day and the last no last day, except where the caller's own start dates bound them; every other parameter goes out unchanged, `histAwd` included.

- A window holds at most 9,500 awards. The 500 left are room for awards NSF adds during the read, about 2,300 a month at its busiest (August 2023: 2,270). A single day may hold up to 9,999.
- An open side is cut as if awards started from 1980 to 2030, or by the set's other dates: from `award_date_from`, or five years before `expiration_date_from`, to one year after `award_date_to`. This decides only how many counts the search takes.
- Requests to count, the first one included, from spreads measured in December 2026: University of Michigan 3, Colorado 3, Washington 3, climate change 5, CAREER 5, quantum 5, machine learning 7, all awards of fiscal 2023 (12,022) 5, California in fiscal 2010 (17,993) 5.
- Counting starts nothing after 40 s of the call. A count that takes too long is asked for again, in the same call if there is time, otherwise by the next.
- An award found in two windows counts once, with the row that came last. One that moves between windows during the read counts once or is missed, and the notice about a changed list says so.
- A list of ten awards or fewer that NSF says is now empty has ended, when the set has other lists.
- A list whose pages show that NSF counts 10,000 awards or more in it, because it grew or was counted wrong, is cut again. A call looks for windows twice at most. The awards already read stay, and each still counts once. A cut set whose windows all count 0 fails as `nsf_unavailable`, and the next call counts them again.

**Two parts.** With `fiscal_year` the cohort starts from two queries (see One Fiscal Year), each cut into windows if it needs it. `/v2/refine` can't leave out awards from before 1976 (it counts 167 for the second part of fiscal 2004, where the award route counts 1), so only the first part is counted there and the exact count of the second is added. The limit on unreadable awards compares them with the awards read, not with those totaled.

**Time decides how far one call reads,** never a row count. Until one of the cohort's pages has finished, a page asks for 100 rows. After that it asks for as many as the latest page would have delivered in 10 s, or in the time left before 45 s if that is shorter, but at least 10 and at most 500. No page starts after 40 s, and every page is aborted at 50 s. An aborted page counts toward the pace, so the next one is smaller and even the heaviest rows get through. Computing the breakdowns and staging 9,999 awards with 40,000 obligation rows took under half a second, so a call ends within about 51 s.

| Speed per connection | 950 average awards (a program over ten years) | 332 LTER awards, the heaviest program sampled | 9,999 average awards |
|:--|:--|:--|:--|
| 230 KB/s | 1 call, 25 s | 1 call, 35 s | 5 calls of 45 s, about 2,300 awards each |
| 460 KB/s | 1 call, 14 s | 1 call, 18 s | 3 calls of 45 s, about 4,400 awards each |

These are simulated from sampled row sizes, with 1 s for the organization list and the count and 0.5 s of overhead per page. A page that fails late and is retried costs at most one more call and never moves the last page past 50 s.

Live on 2026-12-22, Michigan's 10,272 awards took 2 calls (43 s and 5 s) and CAREER's 20,089 took 4 (50, 44, 44, and 28 s), 4,800 to 6,000 awards in each full call. Slow counts cost time, simulated for a set of 15,225 awards that takes 7 counts: at 0.3 to 7 s an answer the first call still reads awards (4,771 down to 1,110); from 8 to 9.9 s it only counts, and one more call is needed. The whole set takes 4 to 5 calls either way.

**Pages.** A cohort is one list or several, each with its own query, count, and unread ranges, read one after the other. A page takes its range when its connection opens, not when it is queued, and puts back whatever it did not read. A call returns `complete: false` and a cursor even when it read nothing, if its pages were waiting behind other analyses or still arriving when time ran out. It throws a page's error only when it read nothing and that page failed for another reason; a cursor it was given stays valid. Awards are keyed by number, so a repeat never counts twice. If NSF's count grows during the read, the extra range is added, and no page ever ends past row 10,000 of its list; any mismatch at the end is disclosed.

**A page without awards** can mean that NSF's count is too high, which it can be past 3,000, or that NSF failed without saying so. Past the last award read it is the end of the list, and the analysis finishes with the mismatch notice. If awards turn up further on, the range is read again. At the start of the list, before an award already read, or with a count of 0, it fails as `nsf_unavailable` and its range stays unread.

**The cursor** is a random 128-bit token for a record in a process-local `CohortStore`: tenant, normalized filters, fiscal year, windows and unread ranges, pace, rows, and target canvas. Once complete, the rows are dropped and only the breakdowns and the 500 largest awards stay, for `top_offset`. A record lasts 30 minutes after its last use. All unfinished cohorts together keep at most 80,000 rows, which is three full ones at about 38 MB each; one with fewer than 100 rows counts for 100. Past that, those that have read nothing go first, then the least recently used, and one that has read nothing never displaces one with rows. Of finished cohorts the store keeps 64, dropping the least recently used. None goes while a call is reading it.

| Situation | Behavior |
|:--|:--|
| Cursor with other filters or another `fiscal_year` | `cursor_mismatch`. The filters sent are laid over the cursor's own and both sets compared as NSF would get them, so a partial set, another order, or a program's code instead of its name still match |
| Cursor expired or server restarted | `cursor_not_found` |
| Two calls with one cursor | They take different ranges of the same record; whichever finishes last computes the result once |
| `canvas_id` sent when continuing | Replaces the target; checked before reading. Once the cohort is finished its rows are gone, so the tables stay where they are |
| Target canvas gone when the read ends | Tables go to a new canvas and the notice says so |
| Caller cancels | Pages in flight abort, their ranges go back, and the record stays |

**Canvas use.** Tables appear only for complete cohorts, named with a random six-character suffix because registering an existing name would replace it. With no `canvas_id` a new canvas is made when the cohort completes. If the tenant already has as many as `CANVAS_MAX_CANVASES_PER_TENANT` allows (500), the one used least recently is dropped to make room, unless tables are being staged on it, so a new analysis still gets its tables; whoever comes back to the dropped one finds it expired. The call that finishes a cohort stages it, and every other call on its cursor waits for the same tables. Behind a cursor, a caller who leaves doesn't stop the staging, since another call may want the tables; a caller alone with its first call does, and the new canvas is dropped. While the canvas and both tables are there, every page of a finished cursor returns `dataset`; after a drop it says how to stage them anew. `ctx.state` holds the filters and totals `nsf_dataframe_describe` shows, under `cohort/<canvas_id>/<suffix>` for the canvas's maximum life. Each call that returns `dataset` writes them, because `ctx.state` takes nothing from a call whose caller has left. Without them the tables still work.

## Requests

`fetchWithTimeout` inside a pacer inside `withRetry`, body read and parse included, with the caller's signal throughout. No identifying header is sent.

| Concern | Decision |
|:--|:--|
| Pacing | Two pacers: `nsf-interactive` (3 in flight, 32 waiting) and `nsf-cohort` (3 in flight, shared by every analysis), so cohort pages never block a search; an analysis's counts go through the interactive one, those of windows two at a time. A cohort page waits in its queue only until 40 s (`maxWaitMs`). Both cool down on 429 from 2 s to 30 s. Disposed in `teardown` |
| Call budget | 50 s from handler entry, as `deadlineMs` and an abort signal; facets and lookups get 10 s in all |
| Attempt timeout | 10 s for counts, facets, lookups, and the organization list. A request for award rows gets the rest of the call's budget, because row size varies too much for an allowance per row |
| Retry | Once, after about 1 s, for network errors, 408, 429, 5xx, HTML answers, and a 10 s timeout. Never for a notification or a parse failure |
| Refine and the organization list | Failures are caught, logged, counted in `nsf.route.degraded`, and become the notices above; a cancelled call still throws |
| Queue overflow | The interactive pacer's `pacer_shed` error becomes `nsf_rate_limited` with its `retryAfter`; the cohort pacer's means that page got no turn |

## Config

| Variable | Required | Default | Description |
|:--|:--|:--|:--|
| `NSF_CLAMP_LIMITS` | No | `true` | `false` rejects a count above its cap instead of lowering it |
| `NSF_DATAFRAME_DROP_ENABLED` | No | `false` | Registers `nsf_dataframe_drop` when a canvas is available |
| `CANVAS_PROVIDER_TYPE` (framework) | No | `none` | `duckdb` enables SQL tables |

Booleans use `z.stringbool()`. The two registration gates read their variables through one-field accessors that `.catch()` to the safe value, so an invalid setting is reported by `getServerConfig()` in `setup()` and not by an import-time stack.

**SQL is off by default and on in every published configuration but the bundle.** `none` is the framework's default, and `createApp()` has no option to change it. The README's install snippets, `server.json`, the plugin manifests, `mcp.json`, and the Dockerfile therefore all set `CANVAS_PROVIDER_TYPE=duckdb`; only `manifest.json` fixes it to `none`. A bare `npx` run without the variable gets every total and breakdown, and each finished analysis says why SQL is off.

**DuckDB can be missing** even with the variable set, because `@duckdb/node-api` is an optional dependency so that an install on an unsupported platform still succeeds. The framework would notice only when the first table is staged. So the SQL gate also awaits `import('@duckdb/node-api')` once at startup. If that fails, the server logs one warning, registers no dataframe tools, passes no canvas to its services, and runs as if the variable were `none`. With SQL off, `nsf_analyze_funding` still declares `canvas_id`, so that sending one gives `canvas_unavailable` and not an unknown-input error, but describes it as `Leave this out. This installation has no canvas.` `htmlparser2` is the one new required dependency.

## Server Instructions

`src/index.ts` sends what no single tool can say: how the tools chain, that only funded awards exist here, that callers share a few connections, that grantee text is data, and which questions the published skill covers. The rest belongs to the tool that needs it: ordering and paging to search, what the money means to get and analysis, the 2026 division codes to `division`, matching by name to the person filters, and maintenance windows to `nsf_unavailable`.

## Published Skill

`skills/nsf-awards-guide/SKILL.md` holds the gates that span calls, which no single tool description can: money in one fiscal year, a field across the 2026 division codes, co-funded programs, terminated awards, absence, namesakes, SQL over several cohorts, and the identifiers that lead to other sources.

## Decisions Log

| Decision | Why |
|:--|:--|
| Historical awards are kept, without an award date | They are real awards with real money. NSF's date for them is the day it loaded them, so showing it would put 1958 awards in fiscal year 2004 |
| Callers carry `canvas_id`; the server keeps no shared canvas | With auth off every caller is one tenant, so a shared canvas would show each caller's tables to all. An explicit id also makes comparing two cohorts one extra input |
| Cohorts are read into memory and staged only when complete | A canvas table can't be appended to, breakdowns must work without DuckDB anyway, and a partial table is an invitation to sum it |
| The cursor points to a server-side record | The unread ranges and rows are far too large for a token, and a record can be checked against its filters and tenant. The cost is that a restart loses it |
| No totals until a cohort is complete | Pages run in award-number order, so a partial sum holds some years and misses others |
| Time, not a row count, ends a call | NSF's speed varied twofold between measurements, so a fixed count would be too small on a good day or time out on a bad one |
| Cohort pages sized by pace | Rows differ more than speeds do. At the slowest rate a fixed 250-row page of LTER awards needs 71 s, so that program could never be totaled; a small fixed page would send NSF several times the requests for ordinary sets |
| A page without awards past the last one read ends the list | NSF's count can stay too high, so failing there would leave such a cohort unfinishable. Failing anywhere else keeps an outage from passing as a small total |
| One unreadable award doesn't fail an analysis | No filter can leave out a single award, so the caller would be stuck. Naming the award keeps the total honest |
| `performance_district` leaves out fellowships in the request to NSF | For most fellows NSF's place of performance is their home. Dropping the rows afterwards would leave them in `total`, and a district with a fellow's name or award title would then confirm the home district |
| Search stops at 250 rows | Bytes would allow 900, but NSF sends every full row and 500 could take 50 s |
| Parentheses are accepted and expanded | NSF ignores them without saying so, but `AND` binding tighter than `OR` makes every grouping writable without them, and grouped synonyms are the most common query a model writes |
| `NOT` inside one alternative is refused | NSF excludes from the whole result, so sending it would answer a different question |
| Words are joined with AND | NSF's OR with no ranking would return thousands of loosely related awards, newest first |
| Search and analysis resolve program names themselves | Finding a code should not cost the caller a separate call |
| One `programs` filter, not one for each of NSF's two lists | Callers know a program's name, not which list holds it. NSF requires both kinds when both are sent, so one filter can say everything two could |
| A name that fits several programs is an error with the candidates | Picking one would total the wrong program, and a result with no awards would read as no matches |
| One division code per call | NSF matches nothing for a list of divisions. The 2026 code is the default because it holds current awards; the notice names the other, and pairs no codes that NSF's list doesn't |
| A named set of characters is rewritten, not all of NFKC | NFKC turns `10⁶` into 106 and `1½` into `11⁄2`, and drops `µm` (167 awards) for `μm` (73) |
| `10⁻⁶` is rewritten to `10⁻6` although `10⁶` stays | NSF reads the first as 10 (18,657 awards) and the second as the words 10 and 6 (93), the same as `10-6` |
| Spellings are added after the query is checked, and dropped when there is no room | A query that is answered as typed must not be refused for spellings the caller never wrote |
| `program_officer` keeps its accents | One officer has 72 awards under a name with `ß` and 2 with `ss`, and NSF takes one spelling there |
| The letters Unicode doesn't split are folded in `fold-name.ts` for every caller | Program, organization, and person comparisons treat them as the same name too, and a fellow whose surname has `ß` is still recognized as a person |
| Publication titles become plain text, without Markdown for italics | The field is searched for elsewhere and pasted into bibliographies, and `content[]` would escape the asterisks |
| `project_outcomes_cut_by_nsf`, not `…_truncated`, and only when true | Callers read "truncated" as this server's doing and look for a way to page |
| An award-number entry is read whole or not at all | Reading the good part of a mixed one hides the part that was dropped |
| Letters that are not NSF's are refused when joined to the digits | In 7,695 deposited award numbers, 28 such entries could be read that way, and none was the award meant |
| `OPP` joined to seven digits is read and named | The Gates Foundation prints its grants that way (all 27 joined `OPP` deposits with seven digits in 16,000 sampled Crossref works), and 4 of its 19 distinct numbers are also unrelated NSF awards. Refusing it would drop a form that works; `RI` had one such deposit, from a university fund |
| Short numbers are read and named, not refused | `923988` is award 0923988, but `DGE-114747` is probably a cut number |
| A fellow's site is compared with every name NSF gives for the fellow, not tested for a word such as University | Real hosts lack such a word (CSIRO, Academia Sinica, UC Davis), and one can hold the fellow's surname. A site that is only the surname is withheld, since nothing tells it from an institution of one word |
| A country code with two meanings is refused, not read as NSF's | `AU` would find Austria's 14 awards, and Australia has 14 too, so nothing about the answer would look wrong |
| Records show a country's name, never NSF's code | The codes are FIPS 10-4, and 71 of them are another country in ISO 3166 |
| Awards of the United States show their country too | Absence then means only that NSF has none. It adds 2% to a page of 50 |
| Facets are checked against the search total | Refine answers an unknown parameter with zeros, which would read as "no awards" |
| Keep the fiscal-year sum through rounding tolerance | The reported amount can include money NSF took back. Small excesses reflect rounding on large awards such as 1647375. A larger excess cannot support a yearly split. |
| `by_obligation_year` and `by_award_year` | Two different years are easily confused under one name |
| `fiscal_year` reads two sets by date, not one by expiration date or a window of award dates | NSF dates some awards as expired before it paid them, and a window of award dates missed 37% of Colorado's fiscal 2025, most of it one ten-year award (see One Fiscal Year) |
| Awards without a yearly split are kept apart in `unsplit_awards` | Nobody can tell what part belongs to the year, and leaving them out unsaid would hide it |
| `largest_awards` ends at 500 and names no person | Every finished analysis keeps its own, and no ranking by money names one |
| Sets of 10,000 to 25,000 are read in windows of start dates | Every award has one that NSF can filter by, and NSF has no filter for a range of award numbers. 25,000 holds CAREER (20,089) with room to grow |
| Windows are halved, and the open side is guessed from the set's other dates | Without the guess, the awards of one fiscal year took 15 requests in 7 rounds; with it 5 in 2 |
| Two counts at a time, kept behind the cursor | One after the other, 6 window counts at 5 s each leave no time to read. Four would leave searches no connection. Keeping them means a slow NSF costs one more call instead of an error |
| A list that reaches 10,000 awards during the read is cut again | NSF serves none past that, so the total would be final without them |
| `median_obligated` is included | "What size does this program fund" is a main question, and SQL isn't always there to answer it |
| Fellows are one group in `by_awardee` | A list of individuals ranked by money serves no funding question |
| `estimated_total` appears only in full records and tables | It is often below the obligated amount after supplements, which misleads in a list |
| Dataframe tools are unregistered without a canvas | A listed tool that can only fail wastes a call |
| SQL paging re-runs the query | Tables are small and never change, so a stored result would only add tables and an input |
| One statement measures a page of SQL results and reads it | A SELECT that calls `random()` can be small when it is measured and huge when it is read |
| `range` and `generate_series` are refused in an expression | There DuckDB makes the whole list while it prepares a statement, where no limit reaches. In place of a table they run under the time limit, which is enough to list years |
| `pi_id` (upstream `piId`) is returned on search rows, full records, and SQL `awards_` | Reversed the earlier exclusion alongside contact fields: `piId` is an opaque nine-digit NSF award-record key (kept as a string with leading zeros), not a contact channel, and it helps group lead-PI awards across institutions. Caveats are surfaced in field descriptions, notices, and the skill: it identifies the lead investigator only (not a co-PI searched for), can retain a former PI's ID after a transfer (e.g. `2203621` and `1926648`), NSF gave some investigators duplicate IDs, it can appear without a `pi` name (e.g. `9705236`), it is absent on pre-1976 awards and some contracts and fellowships, and NSF does not filter by it (`AwardAPI-002`) |
| Two environment variables | Nothing else about NSF's service varies by deployment |

## Known Limitations

- An analysis totals at most 25,000 awards, and a search reaches 10,000. NSF publishes yearly bulk files that would lift both, but its download links returned access errors when tried.
- A server that had just read 20,089 awards and staged them stood at 451 MB, against 112 MB at start (one earlier set of 10,272 was staged on it too).
- Where a tag stood, a publication title can keep a space the publisher did not have: `Pt2.2 Ni(111)`, `cis - and trans-meta`.
- Seven digits alone can be anything, a phone number without its area code included, and are read as an award number. Letters after a number (`1420634-MCB`, `0835531 (CDI)`) and `NSF` with an unlisted program (`NSF EPCN-2337751`) are refused.
- Cursors and canvases live in one process. Several instances need each caller routed to the same one.
- DuckDB runs inside the server's process, and nothing can stop it while it prepares a statement. SQL that takes very long to prepare holds its turn until it is done, and `CANVAS_DEFAULT_MEMORY_LIMIT_MB` does not cover the memory of that step. A deployment that others can reach should run under a memory limit and restart when it exits.
- Spending is not here; NSF's outlays are in USAspending.
- An organization without a UEI whose name holds the investigator's surname and no word such as Inc, LLC, or University is treated as a person, so its city is withheld.
- Masking covers email addresses and phone numbers. A postal address, or ten digits without separators, typed into an abstract would pass through, and a `query` for one word of a postal or email address finds the award whose abstract prints it. The framework's `LOG_TOOL_FAILURE_PAYLOADS`, off by default, would log refused arguments.
- `nsf_list_reference` can lag the award rows: NSF uses a few organization codes its own list omits.
