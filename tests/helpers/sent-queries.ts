/**
 * @fileoverview Reads what each NSF route was asked.
 * @module tests/helpers/sent-queries
 */

/** The decoded query of every request to `route`, in order. A name sent twice is an error. */
export function queriesTo(
  { requests }: { readonly requests: readonly Request[] },
  route: string,
): Record<string, string>[] {
  return requests.flatMap(({ url }) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname !== `/services${route}`) return [];
    const query = Object.fromEntries(searchParams);
    if (Object.keys(query).length !== searchParams.size)
      throw new Error(`${route} was sent one parameter twice: ${[...searchParams.keys()]}`);
    return [query];
  });
}
