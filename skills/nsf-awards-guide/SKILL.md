---
name: nsf-awards-guide
description: Gates and identifier hops for the nsf_* tools over National Science Foundation awards. Covers money in one fiscal year, a field split by the 2026 division codes, managed versus co-funded programs, terminated awards, namesakes, what an empty search proves, and SQL over sets of awards. Use before reporting an NSF total, trend, ranking, or absence, or when following an award to USAspending, Grants.gov, OpenAlex, or Crossref.
license: Apache-2.0
metadata:
  author: cyanheads
  version: "1.0"
---

## Scope

Who NSF funded, for what, and how much it committed, read live from NSF's award database. Go to USAspending for what was paid out, to Grants.gov for calls that are open now, and to OpenAlex for papers an award's own list lacks. The identifiers below lead there.

## Identifiers

| Identifier | Comes from | Leads to |
|:--|:--|:--|
| Award number (`1901031`) | every award row | nsf_get_awards. USAspending files a grant or cooperative agreement as `ASST_NON_1901031_049`. OpenAlex lists papers that acknowledge the bare number, and can hold more than NSF's own list |
| DOI | publications in nsf_get_awards | Crossref or OpenAlex |
| UEI | the awardee on a row, and the key of a `by_awardee` row | the awardee UEI filter here, and the recipient in USAspending |
| ALN (`47.049`) | award rows, or nsf_list_reference | Grants.gov and USAspending. It covers a whole directorate, and one call can list many, so it never identifies a program |
| Division code | nsf_list_reference topic organizations | the division filter. One field can have two; see Gates |
| Program code (`127100`), initiative code (`1045`) | full records in nsf_get_awards, or `applied_filters` after a search by name | the programs filter, and the code columns in SQL |

## Gates

### Before quoting a dollar figure

- **Only `by_obligation_year` belongs to a year.** `by_state`, `by_awardee`, `by_program`, and every other breakdown hold whole-life money, so they can't rank states or institutions for one year. In one program California was third by whole-life money and sixth in fiscal year 2025. For a one-year ranking use the SQL under Workflows, or run one analysis per state or institution and read that year in each.
- **The first rows of `by_obligation_year` are undercounts, not small budgets,** because an award can receive money for years after it is made. For one fiscal year or a trend, start the award dates six fiscal years before the first year you will report, leave the end open, and drop the earlier rows. The fiscal year in progress is still filling.
- **About 111,000 awards from before 1976 carry no award date, type, investigator, program, or directorate.** A total for a state or institution with no dates includes them, their money in `unallocated_amount` and their awards under `Not given`; a filter on any of those fields leaves them out. Start dates are real, so an earliest start date of 1976-01-01 excludes them and a latest one of 1975-12-31 picks that era.
- **A program's total includes awards it only co-funds,** and NSF doesn't publish each program's share. The row for its code in `by_program` is the awards it managed. Report that figure as "awards managed by the program", since other programs can have paid into those too. An initiative such as CAREER tags awards that many programs manage, so read its total and not a `by_program` row.
- **The money in `terminated` is what NSF had committed, not what was cut.** NSF often leaves the obligation untouched: an award ended in 2025 still shows its full $1,006,773 here, while USAspending shows $704,517 paid. Look up each award in USAspending before saying what was lost. Its payment data can start partway through an older award, so compare the obligation in its account data with the total obligation before subtracting. Date any count, because an award that is reinstated seems to lose the mark. Some terminated awards still read as active, so count them by `terminated`.
- **An award at $0 had all its money taken back.** That can mean it moved with its investigator to a new institution under a new number: 1914552 shows $0 here, and 2006194 has its title, its investigator, and the money. Search the title before you call it cancelled.

### Before describing a field or division over time

- **A division that collapses or appears around 2026 was renumbered.** Awards still running moved to a new division code, and most that had ended kept the old one. Either code alone shows a false trend: for mathematics in one state the old division falls from $2.5M in 2021 to $0.05M in 2025, while the two together go from $5.0M to $4.1M.
- **Find both codes yourself.** A notice names the other code for some divisions and not for others: a search on MMS never mentions DMS. nsf_list_reference topic organizations marks the divisions created in 2026; match the field by name. No date separates the two sets, so always take both.
- In any `by_division` list, add the old and new rows of one field.
- If the question is really about one program, filter by the program. Its code spans the change, and both divisions come back together.

### Before saying NSF funded nothing

- **An institution's full name can still miss,** because the awardee can be its foundation or university system. "Georgia Institute of Technology" matches no awardee; more than 5,000 awards are under Georgia Tech Research Corporation. When an institution finds little, put its everyday name in the query with its state, read the awardee on those rows, and filter by that.
- **A UEI misses awards that carry none,** mostly old ones: one university has 9,498 awards by name and 8,005 by UEI. Use the name for history.
- **A partner is not an awardee.** An institution that takes part in another's award appears only in the abstract, so check the query as well as the awardee filter.
- **For awards before about 1990 a topic search sees little more than titles.** Try broader title words, an investigator, or an institution, and say that only titles were searched.
- **A word matches only as written.** With start dates from 2018 through 2020, `permafrost microbe` finds nothing, `permafrost microbial` 15 awards, and `permafrost microb*` 21. End a word with `*` before you call a topic unfunded.
- Word the answer as "NSF lists no award matching this". A proposal that was declined looks exactly the same.

### Before saying "this person"

- **The tools return no person identifier.** One common first and last name matched 44 awards at 22 institutions. List the awards, then group them by middle initial, field, institution, and dates before you count any as one person's.
- A new institution alone doesn't mean a new person, because people move. Different fields, or awards running at the same time in unrelated places, do suggest two. An ORCID or OpenAlex author on a listed paper can settle it.
- **Never total a name.** An analysis by name adds namesakes together and includes awards where the person is only a co-investigator. Narrow it to one institution at a time, and call the result "awards on which they are an investigator", since the money goes to the institution.
- A first name matches only as NSF records it, so Chris misses Christopher. When it finds too little, send the first letter alone, which finds every name that starts with it, and pick from the rows.

## Workflows

### SQL over sets of awards

Where nsf_dataframe_query is listed, a finished nsf_analyze_funding stages an awards table and an obligations table, and its `dataset` field names both along with their `canvas_id`. Call nsf_dataframe_describe with that id for the column names, then nsf_dataframe_query. Send the same `canvas_id` with the next analysis to put its tables beside the first. Each use of a canvas moves its `expires_at` later; once it passes, run the analyses again. Where the tool isn't listed, run one analysis per group and compare the results.

**One field across the reorganization.** Analyze the old division, then the new one on the same canvas with the same other filters. An award has one division, so the sets never overlap:

```sql
SELECT fiscal_year, SUM(amount) AS obligated
FROM (SELECT * FROM obligations_old UNION ALL SELECT * FROM obligations_new)
GROUP BY fiscal_year ORDER BY fiscal_year
```

**One fiscal year by state, institution, or program:**

```sql
SELECT a.awardee_state, SUM(o.amount) AS obligated
FROM obligations_x o JOIN awards_x a ON a.id = o.award_id
WHERE o.fiscal_year = 2025
GROUP BY a.awardee_state ORDER BY obligated DESC
```

Add `AND a.managing_program_code = '127100'` to keep the money of awards that program managed. Sum `o.amount` after this join, never `a.obligated_amount`, which repeats for every year of an award.

- **Two programs, topics, or people can share awards.** Combine their awards tables with `UNION`, which drops the repeats. `UNION ALL` is safe only for sets that can't overlap, such as two divisions.
- **Look for an initiative code in `program_reference_codes` only.** In `program_element_codes`, a pattern for `1045` also catches program `104500`. Equality fails in both columns, because most awards list several codes: in one set `= '1045'` found 1 of 53.
