import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { SEED_PRODUCTS } from '../src/data/seed-products';
import { createMemoryRepositories } from '../src/repositories/memory';

const PASSWORD = 'Sup3rSecret!pw';
const ORIGIN = 'http://localhost:5173';

beforeAll(() => {
  delete process.env.COOKIE_SECURE;
  delete process.env.COOKIE_SAMESITE;
  process.env.CORS_ORIGIN = ORIGIN;
  process.env.NODE_ENV = 'test';
});

function setup() {
  const repositories = createMemoryRepositories({ products: SEED_PRODUCTS });
  const app = createApp({ repositories, authRateLimitMax: 1000 });
  return { app };
}

async function register(app: ReturnType<typeof createApp>, email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/auth/register').send({ email, password: PASSWORD });
  expect(res.status).toBe(201);
  return agent;
}

const validAddress = {
  recipientName: 'Ana Pérez',
  phone: '+54 11 5555-1234',
  street: 'Av. Siempreviva 742',
  apartment: '3B',
  city: 'Buenos Aires',
  province: 'CABA',
  postalCode: 'C1425ABC',
  notes: 'Tocar timbre\nsegundo piso',
};

type Agent = Awaited<ReturnType<typeof register>>;

async function put(agent: Agent, body: unknown) {
  return agent.put('/profile/address').send(body as object);
}

function expectNoLeaks(body: unknown) {
  const text = JSON.stringify(body);
  expect(text).not.toMatch(/passwordHash/i);
  expect(text).not.toMatch(/userId/);
  expect(text).not.toMatch(/"id":"[^"]*"[^}]*"recipientName"/);
}

describe('profile', () => {
  it('rejects guests on GET /profile and PUT /profile/address with 401', async () => {
    const { app } = setup();
    expect((await request(app).get('/profile')).status).toBe(401);
    expect((await request(app).put('/profile/address').send(validAddress)).status).toBe(401);
  });

  it('returns the user and a null address for a new account', async () => {
    const { app } = setup();
    const agent = await register(app, 'nuevo@example.com');
    const res = await agent.get('/profile');
    expect(res.status).toBe(200);
    expect(res.body.shippingAddress).toBeNull();
    expect(res.body.user.email).toBe('nuevo@example.com');
    expect(res.body.user.role).toBe('CUSTOMER');
    expect(typeof res.body.user.id).toBe('string');
    expectNoLeaks(res.body);
  });

  it('saves a valid address and GET returns it normalized', async () => {
    const { app } = setup();
    const agent = await register(app, 'ana@example.com');
    const res = await put(agent, {
      recipientName: '  Ana Pérez  ',
      phone: ' +54 11 5555-1234 ',
      street: ' Av. Siempreviva 742 ',
      apartment: '',
      city: ' Buenos Aires ',
      province: ' CABA ',
      postalCode: ' c1425abc ',
      notes: null,
    });
    expect(res.status).toBe(200);
    const expected = {
      recipientName: 'Ana Pérez',
      phone: '+54 11 5555-1234',
      street: 'Av. Siempreviva 742',
      apartment: null,
      city: 'Buenos Aires',
      province: 'CABA',
      postalCode: 'C1425ABC',
      notes: null,
    };
    expect(res.body.shippingAddress).toMatchObject(expected);
    expect(Object.keys(res.body.shippingAddress).sort()).toEqual([...Object.keys(expected), 'updatedAt'].sort());
    expectNoLeaks(res.body);

    const profile = await agent.get('/profile');
    expect(profile.status).toBe(200);
    expect(profile.body.shippingAddress).toMatchObject(expected);
    expect(profile.body.shippingAddress.updatedAt).toBe(res.body.shippingAddress.updatedAt);
    expectNoLeaks(profile.body);
  });

  it('accepts optional fields, legacy 4-digit postal codes and line breaks in notes', async () => {
    const { app } = setup();
    const agent = await register(app, 'notas@example.com');
    const res = await put(agent, { ...validAddress, postalCode: '1425' });
    expect(res.status).toBe(200);
    expect(res.body.shippingAddress.postalCode).toBe('1425');
    expect(res.body.shippingAddress.apartment).toBe('3B');
    expect(res.body.shippingAddress.notes).toBe('Tocar timbre\nsegundo piso');
  });

  it('replaces the address on a second PUT', async () => {
    const { app } = setup();
    const agent = await register(app, 'reemplazo@example.com');
    expect((await put(agent, validAddress)).status).toBe(200);
    const second = await put(agent, { ...validAddress, street: 'Calle Nueva 1', city: 'Rosario', apartment: null });
    expect(second.status).toBe(200);
    const profile = await agent.get('/profile');
    expect(profile.body.shippingAddress).toMatchObject({ street: 'Calle Nueva 1', city: 'Rosario', apartment: null });
    expect(profile.body.shippingAddress.recipientName).toBe(validAddress.recipientName);
  });

  describe('isolation between users', () => {
    it('does not show the address of user A to user B', async () => {
      const { app } = setup();
      const a = await register(app, 'a@example.com');
      const b = await register(app, 'b@example.com');
      expect((await put(a, validAddress)).status).toBe(200);
      const res = await b.get('/profile');
      expect(res.status).toBe(200);
      expect(res.body.shippingAddress).toBeNull();
      expect(res.body.user.email).toBe('b@example.com');
    });

    it('does not let the PUT of B modify the address of A', async () => {
      const { app } = setup();
      const a = await register(app, 'a2@example.com');
      const b = await register(app, 'b2@example.com');
      expect((await put(a, validAddress)).status).toBe(200);
      const bPut = await put(b, { ...validAddress, street: 'Calle de B 99', recipientName: 'Beto' });
      expect(bPut.status).toBe(200);
      const aProfile = await a.get('/profile');
      expect(aProfile.body.shippingAddress.street).toBe(validAddress.street);
      expect(aProfile.body.shippingAddress.recipientName).toBe(validAddress.recipientName);
      const bProfile = await b.get('/profile');
      expect(bProfile.body.shippingAddress.street).toBe('Calle de B 99');
    });

    it('rejects a userId in the body of B with 400 and leaves A intact', async () => {
      const { app } = setup();
      const a = await register(app, 'a3@example.com');
      const b = await register(app, 'b3@example.com');
      expect((await put(a, validAddress)).status).toBe(200);
      const aId = (await a.get('/profile')).body.user.id as string;
      const res = await put(b, { ...validAddress, userId: aId, street: 'Hackeada 1' });
      expect(res.status).toBe(400);
      expect(typeof res.body.error).toBe('string');
      const aProfile = await a.get('/profile');
      expect(aProfile.body.shippingAddress.street).toBe(validAddress.street);
      expect((await b.get('/profile')).body.shippingAddress).toBeNull();
    });

    it('rejects unknown keys such as id, role or passwordHash with 400', async () => {
      const { app } = setup();
      const agent = await register(app, 'extra@example.com');
      for (const extra of [{ id: 'x' }, { role: 'admin' }, { passwordHash: 'x' }]) {
        const res = await put(agent, { ...validAddress, ...extra });
        expect(res.status).toBe(400);
      }
      expect((await agent.get('/profile')).body.shippingAddress).toBeNull();
    });
  });

  describe('validation', () => {
    const required = ['recipientName', 'phone', 'street', 'city', 'province', 'postalCode'] as const;

    it.each(required)('rejects a missing %s with 400', async (field) => {
      const { app } = setup();
      const agent = await register(app, `falta-${field}@example.com`);
      const body: Record<string, unknown> = { ...validAddress };
      delete body[field];
      const res = await put(agent, body);
      expect(res.status).toBe(400);
      expect(typeof res.body.error).toBe('string');
      expect((await agent.get('/profile')).body.shippingAddress).toBeNull();
    });

    it.each(required)('rejects a %s made only of spaces with 400', async (field) => {
      const { app } = setup();
      const agent = await register(app, `espacios-${field}@example.com`);
      const res = await put(agent, { ...validAddress, [field]: '   ' });
      expect(res.status).toBe(400);
    });

    it.each(required)('rejects a null %s with 400', async (field) => {
      const { app } = setup();
      const agent = await register(app, `null-${field}@example.com`);
      const res = await put(agent, { ...validAddress, [field]: null });
      expect(res.status).toBe(400);
    });

    const limits: Array<[string, number]> = [
      ['recipientName', 100],
      ['street', 150],
      ['apartment', 50],
      ['city', 100],
      ['province', 100],
      ['notes', 300],
    ];

    it.each(limits)('accepts %s at the limit of %i chars and rejects limit+1', async (field, max) => {
      const { app } = setup();
      const agent = await register(app, `limite-${field}@example.com`);
      const ok = await put(agent, { ...validAddress, [field]: 'a'.repeat(max) });
      expect(ok.status).toBe(200);
      expect(ok.body.shippingAddress[field]).toHaveLength(max);
      const bad = await put(agent, { ...validAddress, [field]: 'a'.repeat(max + 1) });
      expect(bad.status).toBe(400);
      expect(typeof bad.body.error).toBe('string');
    });

    it('accepts a phone of 30 chars and rejects 31', async () => {
      const { app } = setup();
      const agent = await register(app, 'tel-limite@example.com');
      expect((await put(agent, { ...validAddress, phone: '1'.repeat(30) })).status).toBe(200);
      expect((await put(agent, { ...validAddress, phone: '1'.repeat(31) })).status).toBe(400);
    });

    it.each(['12345', 'abcdefg', '11 5555 12ab', '11<script>', '+-()  ', '1234567; DROP TABLE'])(
      'rejects the invalid phone %j',
      async (phone) => {
        const { app } = setup();
        const agent = await register(app, 'tel-malo@example.com');
        expect((await put(agent, { ...validAddress, phone })).status).toBe(400);
      },
    );

    it('accepts a phone with exactly 6 digits', async () => {
      const { app } = setup();
      const agent = await register(app, 'tel-seis@example.com');
      expect((await put(agent, { ...validAddress, phone: '(11) 123-456' })).status).toBe(200);
    });

    it.each(['12345', 'ABCDEFGH', 'c14250abc', 'C1425AB', 'C1425ABCD', '1425A', '', '14 25', 'ñ1425ABC', '12345678901'])(
      'rejects the invalid postal code %j',
      async (postalCode) => {
        const { app } = setup();
        const agent = await register(app, 'cp-malo@example.com');
        expect((await put(agent, { ...validAddress, postalCode })).status).toBe(400);
      },
    );

    it.each([
      ['array', []],
      ['string', 'hola'],
      ['null', null],
      ['number', 5],
    ])('rejects a body that is %s with 400', async (_name, body) => {
      const { app } = setup();
      const agent = await register(app, `body-${_name}@example.com`);
      const res = await agent.put('/profile/address').set('Content-Type', 'application/json').send(JSON.stringify(body));
      expect(res.status).toBe(400);
      expect(typeof res.body.error).toBe('string');
    });

    it('rejects an empty body with 400', async () => {
      const { app } = setup();
      const agent = await register(app, 'vacio@example.com');
      expect((await agent.put('/profile/address')).status).toBe(400);
    });

    it.each(['recipientName', 'phone', 'street', 'apartment', 'city', 'province', 'postalCode', 'notes'])(
      'rejects a number in place of a string in %s',
      async (field) => {
        const { app } = setup();
        const agent = await register(app, `tipo-${field}@example.com`);
        expect((await put(agent, { ...validAddress, [field]: 12345678 })).status).toBe(400);
      },
    );

    it.each(['recipientName', 'street', 'city', 'province', 'apartment'])(
      'rejects control characters in %s',
      async (field) => {
        const { app } = setup();
        const agent = await register(app, `ctrl-${field}@example.com`);
        for (const value of ['Ana\u0000Perez', 'Ana\nPerez', 'Ana\tPerez', 'Ana\u007fPerez']) {
          expect((await put(agent, { ...validAddress, [field]: value })).status).toBe(400);
        }
      },
    );

    it('rejects control characters in notes except line breaks', async () => {
      const { app } = setup();
      const agent = await register(app, 'ctrl-notes@example.com');
      expect((await put(agent, { ...validAddress, notes: 'a\u0000b' })).status).toBe(400);
      expect((await put(agent, { ...validAddress, notes: 'a\u001bb' })).status).toBe(400);
      expect((await put(agent, { ...validAddress, notes: 'a\nb' })).status).toBe(200);
    });

    it('does not run validation errors through to a saved address', async () => {
      const { app } = setup();
      const agent = await register(app, 'intacta@example.com');
      expect((await put(agent, validAddress)).status).toBe(200);
      expect((await put(agent, { ...validAddress, city: '' })).status).toBe(400);
      expect((await agent.get('/profile')).body.shippingAddress.city).toBe(validAddress.city);
    });
  });

  describe('hardened validation', () => {
    const labels: Record<string, string> = {
      recipientName: 'Nombre de quien recibe',
      phone: 'Teléfono',
      street: 'Calle y número',
      apartment: 'Piso o departamento',
      city: 'Ciudad',
      province: 'Provincia',
      postalCode: 'Código postal',
      notes: 'Notas',
    };
    const strictFields = ['recipientName', 'phone', 'street', 'apartment', 'city', 'province', 'postalCode'] as const;
    const allFields = [...strictFields, 'notes'] as const;

    // Each case is [name, a value that wraps the invisible char so the rest of the value stays plausible].
    const invisible: Array<[string, string]> = [
      ['U+0085 NEL', '\u0085'],
      ['U+202E bidi override', '‮'],
      ['U+2066 bidi isolate', '⁦'],
      ['U+200B zero-width space', '​'],
      ['U+FEFF BOM', '﻿'],
      ['U+00AD soft hyphen', '­'],
      ['U+2028 line separator', ' '],
      ['U+2029 paragraph separator', ' '],
    ];

    // Valid base value per field, to which the invisible char is added in the middle.
    const base: Record<(typeof strictFields)[number], [string, string]> = {
      recipientName: ['Ana', 'Perez'],
      phone: ['1155', '551234'],
      street: ['Calle', '123'],
      apartment: ['3', 'B'],
      city: ['Buenos', 'Aires'],
      province: ['Ca', 'ba'],
      postalCode: ['C1425', 'ABC'],
    };

    describe.each(strictFields)('%s', (field) => {
      it.each(invisible)('rejects %s in the middle with 400 and the exact message', async (_name, ch) => {
        const { app } = setup();
        const agent = await register(app, `inv-${field}@example.com`);
        const [a, b] = base[field];
        const res = await put(agent, { ...validAddress, [field]: `${a}${ch}${b}` });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe(`El campo «${labels[field]}» contiene caracteres no permitidos`);
      });

      it('rejects a leading U+FEFF before trimming', async () => {
        const { app } = setup();
        const agent = await register(app, `bom-${field}@example.com`);
        const [a, b] = base[field];
        const res = await put(agent, { ...validAddress, [field]: `﻿${a}${b}` });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe(`El campo «${labels[field]}» contiene caracteres no permitidos`);
      });

      it('does not modify the saved address when rejected', async () => {
        const { app } = setup();
        const agent = await register(app, `intact-${field}@example.com`);
        expect((await put(agent, validAddress)).status).toBe(200);
        const before = (await agent.get('/profile')).body.shippingAddress;
        const [a, b] = base[field];
        for (const bad of [`${a}‮${b}`, `${a}<${b}`]) {
          expect((await put(agent, { ...validAddress, street: 'Otra calle 1', [field]: bad })).status).toBe(400);
        }
        const after = (await agent.get('/profile')).body.shippingAddress;
        expect(after).toEqual(before);
      });
    });

    it('rejects a leading U+FEFF in the classic "BOM + Ana" case', async () => {
      const { app } = setup();
      const agent = await register(app, 'bom-ana@example.com');
      const res = await put(agent, { ...validAddress, recipientName: '﻿Ana' });
      expect(res.status).toBe(400);
    });

    describe('notes', () => {
      it('accepts \\n', async () => {
        const { app } = setup();
        const agent = await register(app, 'notes-nl@example.com');
        const res = await put(agent, { ...validAddress, notes: 'linea 1\nlinea 2' });
        expect(res.status).toBe(200);
        expect(res.body.shippingAddress.notes).toBe('linea 1\nlinea 2');
      });

      it.each([...invisible, ['CRLF', '\r\n'], ['CR', '\r']] as Array<[string, string]>)(
        'rejects %s with 400 and the exact message',
        async (_name, ch) => {
          const { app } = setup();
          const agent = await register(app, 'notes-inv@example.com');
          const res = await put(agent, { ...validAddress, notes: `uno${ch}dos` });
          expect(res.status).toBe(400);
          expect(res.body.error).toBe('El campo «Notas» contiene caracteres no permitidos');
        },
      );

      it('rejects a leading U+FEFF in notes', async () => {
        const { app } = setup();
        const agent = await register(app, 'notes-bom@example.com');
        expect((await put(agent, { ...validAddress, notes: '﻿hola' })).status).toBe(400);
      });
    });

    describe('angle brackets', () => {
      const combos: Array<[string, string]> = [
        ['<', 'a<b'],
        ['>', 'a>b'],
        ['<script>', '<script>'],
      ];
      describe.each(allFields)('%s', (field) => {
        it.each(combos)('rejects %j with 400 and the exact message', async (_name, text) => {
          const { app } = setup();
          const agent = await register(app, `ang-${field}@example.com`);
          const res = await put(agent, { ...validAddress, [field]: text });
          expect(res.status).toBe(400);
          expect(res.body.error).toBe(`El campo «${labels[field]}» no puede contener los caracteres < ni >`);
        });
      });
    });

    describe('legitimate Spanish text', () => {
      it('accepts ñ, accents and diaeresis in every text field', async () => {
        const { app } = setup();
        const agent = await register(app, 'tildes@example.com');
        const body = {
          recipientName: 'José Ñandú Güemes',
          phone: '+54 11 5555-1234',
          street: 'Güemes 1234',
          apartment: 'Piso 2º Ñ',
          city: 'Peñalolén',
          province: 'Río Negro',
          postalCode: 'C1425ABC',
          notes: 'Cerca de la plaza Güemes.\nÁngel vive allí, ¿ok?',
        };
        const res = await put(agent, body);
        expect(res.status).toBe(200);
        expect(res.body.shippingAddress).toMatchObject(body);
        expect((await agent.get('/profile')).body.shippingAddress).toMatchObject(body);
      });
    });
  });

  describe('lone surrogates and private use characters', () => {
    const PHONE_MESSAGE =
      'El teléfono solo puede tener números, espacios, +, - y paréntesis, con al menos 6 dígitos (máximo 30 caracteres)';
    const bad: Array<[string, string]> = [
      ['lone high surrogate', 'Bue\uD800nos'],
      ['lone low surrogate', 'Bue\uDC00nos'],
      ['inverted surrogate pair', 'Bue\uDC00\uD800nos'],
      ['private use character', 'Buenos'],
    ];

    it.each(bad)('rejects %s in a strict field (city) with 400 and the exact message', async (_name, city) => {
      const { app } = setup();
      const agent = await register(app, 'sur-city@example.com');
      const res = await put(agent, { ...validAddress, city });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('El campo «Ciudad» contiene caracteres no permitidos');
      expect((await agent.get('/profile')).body.shippingAddress).toBeNull();
    });

    it.each(bad)('rejects %s in notes with 400 and the exact message', async (_name, notes) => {
      const { app } = setup();
      const agent = await register(app, 'sur-notes@example.com');
      const res = await put(agent, { ...validAddress, notes });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('El campo «Notas» contiene caracteres no permitidos');
      expect((await agent.get('/profile')).body.shippingAddress).toBeNull();
    });

    it('rejects a lone surrogate sent as a raw JSON escape with 400, not 500', async () => {
      const { app } = setup();
      const agent = await register(app, 'sur-raw@example.com');
      const raw = JSON.stringify({ ...validAddress, city: 'XX' }).replace('XX', 'Bue\\ud800nos');
      expect(raw).toContain('\\ud800');
      const res = await agent.put('/profile/address').set('Content-Type', 'application/json').send(raw);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('El campo «Ciudad» contiene caracteres no permitidos');
    });

    it('still accepts a valid emoji (surrogate pair) in city and notes', async () => {
      const { app } = setup();
      const agent = await register(app, 'sur-emoji@example.com');
      const res = await put(agent, { ...validAddress, city: 'Villa \u{1F384}', notes: 'Casa \u{1F384}' });
      expect(res.status).toBe(200);
      expect(res.body.shippingAddress.city).toBe('Villa \u{1F384}');
      expect(res.body.shippingAddress.notes).toBe('Casa \u{1F384}');
    });

    it.each(['12345', 'abcdefg', '11 5555 12ab', '+-()  '])(
      'rejects the invalid phone %j with the exact Spanish phone message',
      async (phone) => {
        const { app } = setup();
        const agent = await register(app, 'tel-msg@example.com');
        const res = await put(agent, { ...validAddress, phone });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe(PHONE_MESSAGE);
      },
    );
  });

  describe('Cache-Control', () => {
    it('sends no-store on GET /profile with 200 and 401', async () => {
      const { app } = setup();
      const agent = await register(app, 'cache-get@example.com');
      const ok = await agent.get('/profile');
      expect(ok.status).toBe(200);
      expect(ok.headers['cache-control']).toBe('no-store');
      const guest = await request(app).get('/profile');
      expect(guest.status).toBe(401);
      expect(guest.headers['cache-control']).toBe('no-store');
    });

    it('sends no-store on PUT /profile/address with 200, 400 and 401', async () => {
      const { app } = setup();
      const agent = await register(app, 'cache-put@example.com');
      const ok = await put(agent, validAddress);
      expect(ok.status).toBe(200);
      expect(ok.headers['cache-control']).toBe('no-store');
      const bad = await put(agent, { ...validAddress, city: 'a<b' });
      expect(bad.status).toBe(400);
      expect(bad.headers['cache-control']).toBe('no-store');
      const guest = await request(app).put('/profile/address').send(validAddress);
      expect(guest.status).toBe(401);
      expect(guest.headers['cache-control']).toBe('no-store');
    });

    it('does not send no-store on GET /health', async () => {
      const { app } = setup();
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control'] ?? '').not.toContain('no-store');
    });
  });

  describe('CSRF', () => {
    it('rejects PUT /profile/address with a foreign Origin and does not save', async () => {
      const { app } = setup();
      const agent = await register(app, 'csrf@example.com');
      const res = await agent.put('/profile/address').set('Origin', 'https://evil.example').send(validAddress);
      expect(res.status).toBe(403);
      expect((await agent.get('/profile')).body.shippingAddress).toBeNull();
    });

    it('rejects PUT /profile/address with cross-site Sec-Fetch-Site and no Origin', async () => {
      const { app } = setup();
      const agent = await register(app, 'csrf2@example.com');
      const res = await agent.put('/profile/address').set('Sec-Fetch-Site', 'cross-site').send(validAddress);
      expect(res.status).toBe(403);
      expect((await agent.get('/profile')).body.shippingAddress).toBeNull();
    });

    it('accepts PUT /profile/address with the allowed Origin', async () => {
      const { app } = setup();
      const agent = await register(app, 'csrf3@example.com');
      const res = await agent.put('/profile/address').set('Origin', ORIGIN).send(validAddress);
      expect(res.status).toBe(200);
    });
  });
});
