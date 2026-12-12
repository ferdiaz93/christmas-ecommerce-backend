import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildSignatureManifest,
  normalizeDataId,
  verifyMercadoPagoSignature,
} from '../src/lib/mercadopago-signature';

const SECRET = 's3cret-123';
const TS = '1700000000';

function hmac(manifest: string, secret = SECRET): string {
  return createHmac('sha256', secret).update(manifest).digest('hex');
}

function validInput() {
  return {
    xSignature: `ts=${TS},v1=${hmac(`id:123;request-id:req-1;ts:${TS};`)}`,
    xRequestId: 'req-1',
    dataId: '123',
    secret: SECRET,
  };
}

describe('verifyMercadoPagoSignature', () => {
  it('accepts a valid signature', () => {
    expect(verifyMercadoPagoSignature(validInput())).toBe(true);
  });

  it('accepts a signature whose manifest has no request-id when the header is missing', () => {
    const v1 = hmac(`id:123;ts:${TS};`);
    expect(verifyMercadoPagoSignature({ xSignature: `ts=${TS},v1=${v1}`, xRequestId: undefined, dataId: '123', secret: SECRET })).toBe(true);
  });

  it('rejects a request-id sent but not signed, and a signed request-id that is missing', () => {
    const withoutReq = hmac(`id:123;ts:${TS};`);
    expect(verifyMercadoPagoSignature({ xSignature: `ts=${TS},v1=${withoutReq}`, xRequestId: 'req-1', dataId: '123', secret: SECRET })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...validInput(), xRequestId: undefined })).toBe(false);
  });

  it('lowercases an alphanumeric data.id before building the manifest', () => {
    const v1 = hmac(`id:abc123xyz;request-id:req-1;ts:${TS};`);
    const input = { xSignature: `ts=${TS},v1=${v1}`, xRequestId: 'req-1', dataId: 'ABC123XYZ', secret: SECRET };
    expect(verifyMercadoPagoSignature(input)).toBe(true);
    expect(normalizeDataId('ABC123')).toBe('abc123');
    expect(buildSignatureManifest('ABC123', 'req-1', TS)).toBe(`id:abc123;request-id:req-1;ts:${TS};`);
  });

  it('builds the manifest without the parts that are absent', () => {
    expect(buildSignatureManifest('123', undefined, TS)).toBe(`id:123;ts:${TS};`);
    expect(buildSignatureManifest(undefined, 'r', TS)).toBe(`request-id:r;ts:${TS};`);
  });

  it('accepts spaces after the commas in the header', () => {
    const v1 = hmac(`id:123;request-id:req-1;ts:${TS};`);
    expect(verifyMercadoPagoSignature({ ...validInput(), xSignature: `ts=${TS}, v1=${v1}` })).toBe(true);
    expect(verifyMercadoPagoSignature({ ...validInput(), xSignature: ` ts=${TS} , v1=${v1} ` })).toBe(true);
  });

  it('accepts the header parts in either order', () => {
    const v1 = hmac(`id:123;request-id:req-1;ts:${TS};`);
    expect(verifyMercadoPagoSignature({ ...validInput(), xSignature: `v1=${v1},ts=${TS}` })).toBe(true);
  });

  it.each([
    ['too short', 'abcd'],
    ['too long', 'a'.repeat(65)],
    ['not hexadecimal', 'z'.repeat(64)],
    ['empty', ''],
  ])('rejects a v1 that is %s', (_name, v1) => {
    expect(verifyMercadoPagoSignature({ ...validInput(), xSignature: `ts=${TS},v1=${v1}` })).toBe(false);
  });

  it('rejects when the signed value changes (ts, data.id, request-id, secret)', () => {
    const base = validInput();
    expect(verifyMercadoPagoSignature({ ...base, xSignature: base.xSignature.replace(TS, '1700000001') })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, dataId: '124' })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, xRequestId: 'req-2' })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, secret: 'otro-secreto' })).toBe(false);
  });

  it('rejects a header without ts or without v1', () => {
    const v1 = hmac(`id:123;request-id:req-1;ts:${TS};`);
    expect(verifyMercadoPagoSignature({ ...validInput(), xSignature: `v1=${v1}` })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...validInput(), xSignature: `ts=${TS}` })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...validInput(), xSignature: `ts=abc,v1=${v1}` })).toBe(false);
  });

  it('rejects repeated (array) data.id, request-id and x-signature', () => {
    const base = validInput();
    expect(verifyMercadoPagoSignature({ ...base, dataId: ['123', '123'] })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, xRequestId: ['req-1', 'req-1'] })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, xSignature: [base.xSignature, base.xSignature] })).toBe(false);
  });

  it.each([undefined, ''])('rejects when the secret is %j', (secret) => {
    expect(verifyMercadoPagoSignature({ ...validInput(), secret })).toBe(false);
  });

  it('rejects a signature computed with an empty secret even if the configured secret is empty', () => {
    const v1 = hmac(`id:123;request-id:req-1;ts:${TS};`, '');
    expect(verifyMercadoPagoSignature({ xSignature: `ts=${TS},v1=${v1}`, xRequestId: 'req-1', dataId: '123', secret: '' })).toBe(false);
  });

  it('never throws on hostile or malformed input', () => {
    const weird: unknown[] = [
      undefined,
      null,
      '',
      ' ',
      0,
      1,
      NaN,
      true,
      {},
      [],
      ['a'],
      Symbol('x'),
      () => 1,
      'a'.repeat(100_000),
      '\u0000\u0001\u0002',
      'ts=,v1=',
      ',,,===,,',
      'ts=1,v1=éé',
      '\n\r',
      { toString: () => 'boom' },
    ];
    for (const a of weird) {
      for (const b of weird) {
        expect(() => verifyMercadoPagoSignature({ xSignature: a, xRequestId: b, dataId: a, secret: SECRET })).not.toThrow();
        expect(() => verifyMercadoPagoSignature({ xSignature: b, xRequestId: a, dataId: b, secret: undefined })).not.toThrow();
        expect(verifyMercadoPagoSignature({ xSignature: a, xRequestId: b, dataId: b, secret: SECRET })).toBe(false);
      }
    }
  });
});
