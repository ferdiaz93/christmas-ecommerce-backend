import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Verification of the x-signature header of Mercado Pago webhooks (HMAC-SHA256).
 *
 * Header: "ts=<unix seconds>,v1=<hex hmac>" (parts separated by commas, key=value, order-free).
 * Manifest: "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" where data.id is the `data.id` query
 * param (lowercased when alphanumeric) and x-request-id is the request header. A part whose value is
 * missing is omitted from the manifest, as the Mercado Pago documentation says. The expected value
 * is hex(HMAC-SHA256(secret, manifest)) and is compared in constant time.
 *
 * Sources: Mercado Pago developers, "Webhooks" (es, notifications/webhooks) and the official Node SDK
 * (mercadopago@3.7.0, dist/utils/webhook/index.js: parseSignatureHeader / buildManifest).
 */

export interface SignatureInput {
  /** Raw x-signature header. */
  xSignature: unknown;
  /** Raw x-request-id header. */
  xRequestId: unknown;
  /** Raw `data.id` query param. */
  dataId: unknown;
  secret: string | undefined;
}

const MAX_HEADER_LENGTH = 512;
const HEX_SHA256 = /^[0-9a-f]{64}$/;

/** First value of a header/query param as a trimmed non-empty string of bounded length, else undefined. */
function single(value: unknown, max = 256, allowed: RegExp = /^[\x21-\x7e]+$/): string | undefined {
  // A repeated param or header is ambiguous: reject it instead of picking one value.
  const raw = Array.isArray(value) ? undefined : value;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.length > max) return undefined;
  // Only printable ASCII: the values go into the manifest verbatim.
  if (!allowed.test(trimmed)) return undefined;
  return trimmed;
}

/** Whether the raw value is absent (missing or blank), so its manifest part must be omitted. */
function isAbsent(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

/**
 * Optional manifest part: absent -> { ok: true, value: undefined }; present and well-formed ->
 * its value; present but malformed (array, too long, non-printable) -> { ok: false }, so a malformed
 * value can never be silently dropped from the manifest.
 */
function optionalPart(value: unknown, max: number): { ok: boolean; value?: string } {
  if (isAbsent(value)) return { ok: true };
  const v = single(value, max);
  return v === undefined ? { ok: false } : { ok: true, value: v };
}

function parseHeader(header: string): { ts?: string; v1?: string } {
  const out: { ts?: string; v1?: string } = {};
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const value = part.slice(eq + 1).trim();
    if (value === '') continue;
    if (key === 'ts') out.ts = value;
    else if (key === 'v1') out.v1 = value.toLowerCase();
  }
  return out;
}

/** data.id as it goes into the manifest: lowercased when alphanumeric (payment ids are numeric). */
export function normalizeDataId(dataId: string): string {
  return /^[a-zA-Z0-9]+$/.test(dataId) ? dataId.toLowerCase() : dataId;
}

/** Manifest exactly as Mercado Pago signs it; parts without a value are omitted. */
export function buildSignatureManifest(dataId: string | undefined, requestId: string | undefined, ts: string): string {
  let manifest = '';
  if (dataId !== undefined) manifest += `id:${normalizeDataId(dataId)};`;
  if (requestId !== undefined) manifest += `request-id:${requestId};`;
  manifest += `ts:${ts};`;
  return manifest;
}

/** True only for a well-formed header whose v1 matches the HMAC of the manifest. Never throws. */
export function verifyMercadoPagoSignature(input: SignatureInput): boolean {
  if (!input.secret) return false;
  // The header may carry spaces after the commas ("ts=..., v1=..."): printable ASCII plus space.
  const header = single(input.xSignature, MAX_HEADER_LENGTH, /^[\x20-\x7e]+$/);
  if (header === undefined) return false;
  const { ts, v1 } = parseHeader(header);
  if (ts === undefined || !/^\d{1,20}$/.test(ts)) return false;
  if (v1 === undefined || !HEX_SHA256.test(v1)) return false;

  const dataId = optionalPart(input.dataId, 128);
  const requestId = optionalPart(input.xRequestId, 128);
  if (!dataId.ok || !requestId.ok) return false;

  const manifest = buildSignatureManifest(dataId.value, requestId.value, ts);
  const expected = createHmac('sha256', input.secret).update(manifest).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(v1, 'utf8');
  // Both are 64 hex chars here; the length check keeps timingSafeEqual from throwing.
  return a.length === b.length && timingSafeEqual(a, b);
}
