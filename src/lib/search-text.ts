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
