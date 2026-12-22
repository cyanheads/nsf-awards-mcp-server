/**
 * @fileoverview Answers of `/v2/refine`, NSF's counting service, in the shape it sends them.
 * @module tests/helpers/category-counts
 */

/** Codes of one category with the number of awards under each. */
type Buckets = readonly (readonly [key: string, docCount: number])[];

interface Counted {
  awardTypes?: Buckets;
  countries?: Buckets;
  directorates?: Buckets;
  /** The five size bands. Every award falls in one, so together they are the real total. */
  sizes?: Buckets;
  states?: Buckets;
}

/** A body of `/v2/refine`. A category that is left out has no counts. */
export function countsBody({ awardTypes, countries, directorates, sizes, states }: Counted = {}) {
  const list = (buckets: Buckets = []) => buckets.map(([key, docCount]) => ({ docCount, key }));
  return {
    'inst.st_code': list(states),
    'inst.ctry_code': list(countries),
    org_code_dir: list(directorates),
    awd_istr_code: list(awardTypes),
    amd_amt: list(sizes),
  };
}
