---
name: nsf-awards-guide
description: Gates and identifier hops for the nsf_* tools over National Science Foundation awards. Covers money in one fiscal year, a field split by the 2026 division codes, managed versus co-funded programs, terminated awards, namesakes, what an empty search proves, and SQL over sets of awards. Use before reporting an NSF total, trend, ranking, or absence, or when following an award to USAspending, Grants.gov, OpenAlex, or Crossref.
license: Apache-2.0
metadata:
  author: cyanheads
  version: "1.4"
---

## Scope

Who NSF funded, for what, and how much it committed, read live from NSF's award database. Go to USAspending for what was paid out, to Grants.gov for calls that are open now, and to OpenAlex for papers an award's own list lacks. The identifiers below lead there.

## Identifiers

| Identifier | Comes from | Leads to |
|:--|:--|:--|
| Award number (`1901031`) | every award row | nsf_get_awards. USAspending files a grant or cooperative agreement as `ASST_NON_1901031_049`. OpenAlex lists papers that acknowledge the bare number, and can hold more than NSF's own list |
| PI ID | `pi_id` on search rows, full records, and SQL `awards_` | Helps group awards by lead investigator across institutions. Lead PI only (not a co-PI searched for), can retain a former PI's ID after a transfer, and some people have two IDs; NSF does not filter by it |
| DOI | `doi` and any `additional_dois` on a publication in nsf_get_awards | Look up each in Crossref or OpenAlex. A correction can come first. Check titles and relations before citing the paper |
| UEI | the awardee on a row, and the key of a `by_awardee` row | the awardee UEI filter here, and the recipient in USAspending. A `by_awardee` UEI row joins pre-UEI awards matching the same name and state (without conflicting countries), so it can hold more awards than filtering by `awardee_uei` returns |
| Parent UEI | `awardee.parent_uei` in search or detail | Use `awardee_parent_uei` for a system and check the campuses in `by_awardee`. Adding `awardee_uei` restricts the result to one direct recipient |
| ALN (`47.049`) | award rows, or nsf_list_reference | Grants.gov and USAspending. It covers a whole directorate, and one call can list many, so it never identifies a program. NSF shows an award's current listing while USAspending keeps the original one; retired listings (`47.080`, `47.081`, `47.082`) find none here (for Recovery Act awards, send `6890` in `programs`) |
| Division code | nsf_list_reference topic organizations | the division filter. One field can have two; see Gates |
| Program code (`127100`), initiative code (`1045`) | full records in nsf_get_awards, or `applied_filters` after a search by name | the programs filter, and the code columns in SQL |

## Gates

### Before quoting a dollar figure

- **For one fiscal year, send `fiscal_year`.** `by_state`, `by_awardee` and `largest_awards` then rank that year. Report `unsplit_awards` separately. Its lifetime dollars cannot be assigned to the year. Without `fiscal_year` the rankings cover whole awards, which can change the order.
- **For a trend, choose awards by expiration date.** Set `expiration_date_from` to the first day of the first fiscal year you will report (2020-10-01 for fiscal 2021), no earlier than fiscal 1980. Omit other date filters and status. Drop earlier rows of `by_obligation_year` because they undercount funding. Even the remaining years can miss obligations recorded after expiration and money without a yearly split (`unallocated_amount`). Check an individual year with `fiscal_year`.
- **If a set is over 25,000 awards,** split a trend by start date into windows that don't overlap and add up the same year from each. With `fiscal_year`, which takes no dates, split by directorate or state.
- **About 111,000 awards from before 1976 carry no award date, type, investigator, program, directorate, country, or place of performance.** A total for a state or institution with no dates includes them, their awards under `Not given` and their money in `unallocated_amount`, or in `unsplit_awards` with `fiscal_year`; a filter on any of those fields leaves them out, so a total for the country United States misses them, though most have a state. Start dates are real, so an earliest start date of 1976-01-01 excludes them and a latest one of 1975-12-31 picks that era.
- **A program's total includes awards it only co-funds,** and NSF doesn't publish each program's share. The row for its code in `by_program` is the awards it managed. Report that figure as "awards managed by the program", since other programs can have paid into those too. An initiative such as CAREER tags awards that many programs manage, so read its total and not a `by_program` row.
- **The money in `terminated` is what NSF had committed, not what was cut.** NSF often leaves the obligation untouched: 1901031, ended in 2025, still shows its full $1,006,773 here, while USAspending shows $704,517 paid. Look up each award in USAspending before saying what was lost. Its payment data can start partway through an older award, so compare the obligation in its account data with the total obligation before subtracting. Date any count, because an award that is reinstated seems to lose the mark. Some terminated awards still read as active, so count them by `terminated`.
- **Check `reported_obligated` when a search row looks outside the amount range.** Filters and size facets use that figure. On 1914552 the reported $907,462 nets to $0. Award 2006194 has the same title, investigator and money. Check for a transfer before calling a zero-net award cancelled.
- **Count awards separately from projects.** `collaborative_awards` counts titles with a collaboration marker. If the set includes partner awards for one project, there are fewer projects than awards. Each award holds its own share. NSF does not link partners, so search the quoted title with `title_only: true` and compare institutions and dates.

### Before describing a field or division over time

- **A division that collapses or appears around 2026 was renumbered.** Awards still running moved to a new division code, and most that had ended kept the old one. Either code alone shows a false trend: for mathematics in one state the old division falls from $2.5M in 2021 to $0.05M in 2025, while the two together go from $5.0M to $4.1M.
- **Take both codes.** A call searches one. Its notice names the other, or lists several when NSF split the division or gave it a new field: pick the one for yours (mathematics is DMS before and MMS after), make a second call, and add the two. nsf_list_reference topic organizations marks the divisions created in 2026. No date separates the two sets.
- In any `by_division` list, add the old and new rows of one field.
- If the question is really about one program, filter by the program. Its code spans the change, and both divisions come back together.

### Before saying NSF funded nothing

- **An institution's full name can still miss,** because the awardee can be its foundation or university system. Common official names (such as `Georgia Institute of Technology` or `Pennsylvania State University`) are rewritten for `awardee_name`, and a leading `The ` is dropped, but other institutions are still recorded under a foundation or shortened form. When an institution finds little, try the campus or city word alone, or put its everyday name in the query with its state, read the awardee on those rows, and filter by that.
- **A UEI misses awards that carry none,** mostly old ones: one university has 9,498 awards by name and 8,005 by UEI. Use the name for history. Even a campus with a UEI can lack a recorded parent. Check individual campuses before calling a system total complete.
- **A partner is not an awardee.** Check the performance site filter for work done at an institution while another holds the award (39 awards are carried out at Oak Ridge National Laboratory, 25 of them held by others), and the query for a partner named only in the abstract. For work carried out in another country, use `performance_country` (distinct from `awardee_country`, largely unpopulated before 2000, and withheld on output for fellows without a host institution). A fellow holds their own award, so look for an institution's fellows by performance site and award type, for those who started in 2012 or later.
- **For awards before about 1990 a topic search sees little more than titles.** Try broader title words, an investigator, or an institution, and say that only titles were searched.
- **A word matches only as written.** With start dates from 2018 through 2020, `permafrost microbe` finds nothing, `permafrost microbial` 15 awards, and `permafrost microb*` 21. End a word with `*` before you call a topic unfunded. An accented word also finds its plain spelling, but not the reverse: a search for El Nino finds 845 of the 1,061 awards that El Niño finds, so send the accented form.
- **A missing passage in a cut report proves nothing.** `project_outcomes_cut_by_nsf: true` means NSF no longer has the rest of the report, or cut it before any text.
- Word the answer as "NSF lists no award matching this". A proposal that was declined looks exactly the same.

### Before saying "this person"

- **Use `pi_id` to group lead-investigator awards across institutions, then verify.** One common first and last name matched 44 awards at 22 institutions. `pi_id` identifies the lead PI only (awards where the person is a co-PI carry the lead's ID), can retain a former PI's ID after a transfer, is absent on pre-1976 awards and some contracts and fellowships, and some people have two IDs. Still check middle initial, field, institution, and dates before counting awards as one person's.
- A new institution alone doesn't mean a new person, because people move. Different fields, or awards running at the same time in unrelated places, do suggest two. An ORCID or OpenAlex author on a listed paper can settle it.
- **Never total a name.** An analysis by name adds namesakes together and includes awards where the person is only a co-investigator. Narrow it to one institution at a time, and call the result "awards on which they are an investigator", since the money goes to the institution.
- **NSF records most names without accents and some without apostrophes or periods.** A one-word accented or internal-apostrophe last or first name (`Muñoz`, `O'Brien`) is searched both ways, but multi-word, hyphenated, or dotted names (`O'Brien-Smith`, `St. John`), and `program_officer` accents or apostrophes, are searched only as typed: repeat the call without them. An unaccented or apostrophe-free name never finds the marked form, so try that spelling too.
- A first name matches only as NSF records it, so Chris misses Christopher. When it finds too little, send the first letter alone, which finds every name that starts with it, and pick from the rows.

## Workflows

### SQL over sets of awards

Where nsf_dataframe_query is listed, a finished nsf_analyze_funding stages an awards table and an obligations table, and its `dataset` field names both along with their `canvas_id`. Call nsf_dataframe_describe with that id for the column names, then nsf_dataframe_query. Send the same `canvas_id` with the next analysis to put its tables beside the first. Each use can extend `expires_at` up to seven days after creation. A busy public server can reclaim an idle canvas earlier. If it disappears, rerun the analyses. Where the tool isn't listed, run one analysis per group and compare the results.

**One field across the reorganization.** Analyze the old division, then the new one on the same canvas with the same other filters. An award has one division, so the sets never overlap:

```sql
SELECT fiscal_year, SUM(amount) AS obligated
FROM (SELECT * FROM obligations_old UNION ALL SELECT * FROM obligations_new)
GROUP BY fiscal_year ORDER BY fiscal_year
```

**One fiscal year, cut another way.** `fiscal_year` alone ranks states, institutions, programs, and awards. For anything else, such as states within the awards one program managed, run the analysis with `fiscal_year` and filter the obligations table by year too, because the tables hold the whole life of each award:

```sql
SELECT a.awardee_state, SUM(o.amount) AS obligated
FROM obligations_x o JOIN awards_x a ON a.id = o.award_id
WHERE o.fiscal_year = 2025
GROUP BY a.awardee_state ORDER BY obligated DESC
```

Add `AND a.managing_program_code = '127100'` to keep the money of awards that program managed. Sum `o.amount` after this join, never `a.obligated_amount`, which repeats for every year of an award. No breakdown goes by country; group by `a.awardee_country` or `a.performance_country` for that (`performance_country` is distinct from `awardee_country` and is `NULL` for fellows without a host institution).

- **Two programs, topics, or people can share awards.** Combine their awards tables with `UNION`, which drops the repeats. `UNION ALL` is safe only for sets that can't overlap, such as two divisions.
- **Look for an initiative code in `program_reference_codes` only.** In `program_element_codes`, a pattern for `1045` also catches program `104500`. Equality fails in both columns, because most awards list several codes: in one set `= '1045'` found 1 of 53.
