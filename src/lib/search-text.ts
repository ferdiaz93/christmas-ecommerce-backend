/**
 * Normalizes text for accent- and case-insensitive search: lowercase, NFD, combining marks
 * (\p{M}) removed. "Árbol Navideño" -> "arbol navideno". Used for the stored Product.searchText
 * and for the `q` search term, so both sides always go through the same function.
 */
export function normalizeSearchText(value: string): string {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '');
}

/** Value of Product.searchText: name and description, normalized. */
export function buildProductSearchText(name: string, description: string): string {
  return normalizeSearchText(`${name} ${description}`);
}

/** LIKE wildcards and the escape character. Replaced by a space in search terms, never matched literally. */
const LIKE_SPECIAL_CHARS = /[%_\\]/g;

/**
 * The search term actually used against searchText: q normalized like searchText, with %, _ and \
 * replaced by a space (so no LIKE wildcard can reach the query, whatever the ORM escapes, and
 * "papa_noel" searches "papa noel"), whitespace runs collapsed to one space and trimmed.
 * An empty result means "nothing to search": callers must return no products, not the full list.
 */
export function toSearchTerm(q: string): string {
  return normalizeSearchText(q).replace(LIKE_SPECIAL_CHARS, ' ').replace(/\s+/g, ' ').trim();
}
