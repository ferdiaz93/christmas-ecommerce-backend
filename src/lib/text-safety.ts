/**
 * Character rules shared by every free-text field that other people see (shipping address in the
 * admin orders panel, product reviews on the public catalog).
 */

/**
 * Invisible characters are not allowed: Unicode Cc (C0, DEL, C1) and Cf (bidi overrides and
 * isolates, zero-width chars, BOM, soft hyphen...), plus the line/paragraph separators.
 * Also rejected: Cs (lone surrogates, i.e. malformed UTF-16 that PostgreSQL cannot store; with the
 * `u` flag a valid surrogate pair is one code point and does not match) and Co (private use).
 * Cn (unassigned) is deliberately NOT included: it would reject emojis newer than the engine.
 * Check it on the raw value, before trimming, so they are rejected even at the edges.
 */
export const INVISIBLE_CHARS = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\u2028\u2029]/u;

/** Same as INVISIBLE_CHARS, but allows line breaks (\n only) for multi-line text. */
export const INVISIBLE_CHARS_EXCEPT_NEWLINE = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Co}\u2028\u2029]/u;

/** < and > are rejected in text shown to other users, to reduce the risk of stored XSS in the frontend. */
export const ANGLE_BRACKETS = /[<>]/;
