/**
 * @fileoverview Markdown for award records and notices, shared by the tools that return them.
 * @module mcp-server/tools/render-award
 */

import { escapeMarkdownInline, markdown, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import type { AppliedFilters } from '@/services/nsf/award-filters.js';
import type {
  AwardDetail,
  AwardRow,
  AwardSummary,
  Publication,
} from '@/services/nsf/award-mapper.js';
import { describeProgram } from '@/services/nsf/programs.js';

/** Heading and five lines: number and money, people, awardee, program, dates and counts. */
function renderCommon(
  award: Omit<AwardSummary, 'abstract_snippet' | 'performance_site'>,
): string[] {
  const { awardee } = award;
  const about = [awardee.kind, awardee.city, awardee.state, awardee.country];
  return [
    `### ${markdownLink(award.title || award.id, award.award_url)}`,
    joinFields([
      field('Award', award.id),
      field('Type', award.award_type),
      field('Obligated', dollars(award.obligated_amount)),
      field("NSF's reported total", dollars(award.reported_obligated)),
      field('Active', yesNo(award.active)),
      field('Terminated', yesNo(award.terminated)),
    ]),
    joinFields([
      field('PI', award.pi ?? 'not given'),
      field('PI ID', award.pi_id),
      field('Co-PIs', award.co_pis.join('; ')),
      field('Former investigators', award.former_investigators.join('; ')),
    ]),
    joinFields([
      field('Awardee', `${awardee.name ?? 'not given'} (${about.filter(Boolean).join(', ')})`),
      field('UEI', awardee.uei),
      field('Parent UEI', awardee.parent_uei),
    ]),
    joinFields([
      field(
        'Managing program',
        [award.managing_program_code, award.managing_program_name].filter(Boolean).join(' '),
      ),
      field('Programs', award.program_names),
      field('Program officer', award.program_officer),
      field('Directorate', award.directorate),
      field('Division', [award.division, award.division_code].filter(Boolean).join(' ')),
      field('ALN', award.alns.join(', ')),
    ]),
    joinFields([
      field('Awarded', award.award_date),
      field('Starts', award.start_date),
      field('Expires', award.expiration_date),
      field('Publications', String(award.publication_count)),
      field('Outcomes report', yesNo(award.has_project_outcomes)),
    ]),
  ].filter(Boolean);
}

/** An award in a list of search results. */
export function renderSummary(award: AwardSummary): string {
  const lines = asLines(
    [...renderCommon(award), field('Performance site', award.performance_site)].filter(Boolean),
  );
  return award.abstract_snippet
    ? `${lines}\n\n${escapeMarkdownInline(award.abstract_snippet)}`
    : lines;
}

/** A full record. */
export function renderDetail(award: AwardDetail): string {
  const site = award.performance_site;
  const lines = [
    ...renderCommon(award),
    joinFields([
      field(
        'Performance site',
        [site?.name, site?.city, site?.state, site?.country].filter(Boolean).join(', '),
      ),
      field('Congressional district', site?.congressional_district),
    ]),
    joinFields([
      field('Program elements', award.program_element_codes.join(', ')),
      field('Reference codes', award.program_reference_codes.join(', ')),
      field('Reference names', award.program_reference_names),
    ]),
    joinFields([
      field(
        'Obligated by fiscal year',
        award.obligations_by_fiscal_year
          .map(({ amount, fiscal_year }) => `${fiscal_year}: ${dollars(amount)}`)
          .join('; '),
      ),
      field('Estimated total', dollars(award.estimated_total)),
    ]),
    joinFields([
      field('Status note', award.nsf_status_note),
      field('Last amended', award.latest_amendment_date),
    ]),
  ].filter(Boolean);
  const sections = [asLines(lines)];
  if (award.abstract)
    sections.push('**Abstract**', markdown().codeBlock(award.abstract, 'text').build().trim());
  if (award.publications) {
    const count =
      award.publications.length < award.publication_count
        ? `${award.publications.length} of ${award.publication_count}`
        : String(award.publications.length);
    sections.push(
      joinFields([
        `**Publications: ${count}**`,
        field('Next publications offset', award.publications_next_offset?.toString()),
      ]),
      award.publications.map(renderPublication).join('\n'),
    );
  }
  if (award.project_outcomes_cut_by_nsf)
    sections.push('**Project outcomes report (cut off by NSF)**');
  else if (award.project_outcomes) sections.push('**Project outcomes report**');
  if (award.project_outcomes) sections.push(quote(award.project_outcomes));
  return sections.filter(Boolean).join('\n\n');
}

function renderPublication(publication: Publication): string {
  const citation = [
    publication.title,
    publication.authors,
    publication.journal,
    publication.year,
    publication.volume && `vol. ${publication.volume}`,
    publication.pages && `pp. ${publication.pages}`,
    publication.doi && `doi:${publication.doi}`,
    ...(publication.additional_dois?.map((doi) => `doi:${doi}`) ?? []),
    publication.other_identifier && `identifier: ${publication.other_identifier}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const links = [
    publication.url && markdownLink('source', publication.url),
    publication.full_text_url && markdownLink('full text', publication.full_text_url),
  ];
  return `- ${[escapeMarkdownInline(citation), ...links].filter(Boolean).join(' · ')}`;
}

/** The notice for any set of awards chosen by `performance_district`. */
export const INDIVIDUALS_LEFT_OUT =
  'Awards to individuals, such as fellowships, are left out, because NSF often files them under a home address.';

/** Names the awards whose money is unknown, or `undefined` when every figure could be read. */
export function unreadableMoneyNotice(rows: AwardRow[]): string | undefined {
  const ids = rows.filter(({ money }) => !money).map(({ id }) => id);
  if (ids.length === 0) return;
  return `NSF's money field could not be read for ${ids.join(', ')}; see ${ids.length === 1 ? 'its award page' : 'their award pages'}.`;
}

/**
 * What to know about the outcomes reports of one or more awards read with them: which ones NSF cut,
 * or that there is none. A report cut down to nothing is not a missing one.
 */
export function outcomesNotice(awards: AwardDetail[]): string | undefined {
  const partialCut = awards
    .filter((award) => award.project_outcomes_cut_by_nsf && award.project_outcomes)
    .map(({ id }) => id);
  const emptyCut = awards
    .filter((award) => award.project_outcomes_cut_by_nsf && !award.project_outcomes)
    .map(({ id }) => id);
  const parts = [
    partialCut.length > 0 &&
      `NSF cut off the outcomes report of ${partialCut.join(', ')}; its API does not have the rest.`,
    emptyCut.length > 0 &&
      `NSF has an outcomes report for ${emptyCut.join(', ')}, but cut it before any text; its API returns none of it.`,
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(' ');
  if (awards.every((award) => !award.has_project_outcomes))
    return 'None of these awards has an outcomes report yet.';
  return;
}

/** A notice in `content[]`. It can hold text from NSF or the caller, so it is escaped. */
export function renderNotice(notice: string | undefined): string {
  return notice ? quote(escapeMarkdownInline(notice)) : '';
}

/** Every filter that was applied, one after the other, with its value escaped. */
export function renderAppliedFilters({ programs, ...filters }: AppliedFilters): string {
  const applied = Object.entries({ ...filters, programs: programs?.map(describeProgram) })
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name} ${Array.isArray(value) ? value.join(', ') : value}`);
  return `**Filters applied:** ${escapeMarkdownInline(applied.join('; '))}`;
}

/** Joins lines with hard breaks, so each one stays on its own line. */
function asLines(lines: string[]): string {
  const [heading = '', ...rest] = lines;
  return [heading, rest.join('\\\n')].join('\n');
}

/** `**Label:** value`, or nothing for an absent value. */
export function field(label: string, value: string | undefined): string {
  return value ? `**${label}:** ${escapeMarkdownInline(value)}` : '';
}

/** One line of the fields that are present. */
export function joinFields(fields: string[]): string {
  return fields.filter(Boolean).join(' · ');
}

function quote(text: string): string {
  return text
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

const yesNo = (value: boolean) => (value ? 'yes' : 'no');

/** `$477,767`, with cents only when there are some. */
export function dollars(amount: number): string;
export function dollars(amount: number | undefined): string | undefined;
export function dollars(amount: number | undefined): string | undefined {
  return amount?.toLocaleString('en-US', {
    currency: 'USD',
    style: 'currency',
    trailingZeroDisplay: 'stripIfInteger',
  });
}
