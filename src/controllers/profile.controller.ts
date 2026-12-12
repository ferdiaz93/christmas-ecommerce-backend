import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http-error';
import { ANGLE_BRACKETS, INVISIBLE_CHARS, INVISIBLE_CHARS_EXCEPT_NEWLINE } from '../lib/text-safety';
import { parseInput } from '../lib/validation';
import type { ShippingAddressInput } from '../repositories/types';
import type { ProfileService } from '../services/profile.service';

const BODY_MESSAGE = 'La dirección debe enviarse como un objeto JSON con campos válidos';

// Character rules live in src/lib/text-safety.ts: invisible chars are checked on the raw value
// (before trim), notes may contain \n, and an address never needs < or > (the admin sees it in
// the orders panel).

const invalidCharsMessage = (label: string) => `El campo «${label}» contiene caracteres no permitidos`;
const angleBracketsMessage = (label: string) => `El campo «${label}» no puede contener los caracteres < ni >`;

/** Base string for every address field: rejects invisible chars (raw), trims and rejects < and >. */
function safeString(label: string, typeMessage: string, max: number, invisible: RegExp = INVISIBLE_CHARS) {
  return z
    .string({ error: typeMessage })
    .refine((value) => !invisible.test(value), { error: invalidCharsMessage(label), abort: true })
    .trim()
    .max(max, { error: typeMessage })
    .refine((value) => !ANGLE_BRACKETS.test(value), { error: angleBracketsMessage(label), abort: true });
}

/** Digits, spaces, +, - and parentheses, with at least 6 digits. */
const PHONE = /^[0-9 +\-()]+$/;
/** CPA ("C1425ABC") or the legacy 4-digit code. Checked after uppercasing. */
const POSTAL_CODE = /^(?:[A-Z]\d{4}[A-Z]{3}|\d{4})$/;

function requiredText(label: string, max: number) {
  const message = `Completá el campo «${label}» (máximo ${max} caracteres)`;
  return safeString(label, message, max).refine((value) => value.length > 0, { error: message });
}

/** Missing, null or blank becomes null. */
function optionalText(label: string, max: number, invisible: RegExp = INVISIBLE_CHARS) {
  const message = `El campo «${label}» admite como máximo ${max} caracteres`;
  return safeString(label, message, max, invisible)
    .nullish()
    .transform((value) => (value ? value : null));
}

const PHONE_MESSAGE =
  'El teléfono solo puede tener números, espacios, +, - y paréntesis, con al menos 6 dígitos (máximo 30 caracteres)';
const POSTAL_CODE_MESSAGE = 'El código postal no es válido (ej.: C1425ABC o 1425)';

const addressBodySchema = z.strictObject(
  {
    recipientName: requiredText('Nombre de quien recibe', 100),
    phone: safeString('Teléfono', PHONE_MESSAGE, 30).refine(
      (value) => PHONE.test(value) && value.replace(/\D/g, '').length >= 6,
      { error: PHONE_MESSAGE },
    ),
    street: requiredText('Calle y número', 150),
    apartment: optionalText('Piso o departamento', 50),
    city: requiredText('Ciudad', 100),
    province: requiredText('Provincia', 100),
    postalCode: safeString('Código postal', POSTAL_CODE_MESSAGE, 10)
      .transform((value) => value.toUpperCase())
      .refine((value) => POSTAL_CODE.test(value), { error: POSTAL_CODE_MESSAGE }),
    notes: optionalText('Notas', 300, INVISIBLE_CHARS_EXCEPT_NEWLINE),
  },
  // Covers a non-object body and unknown keys (e.g. userId): the address always belongs to the session.
  { error: BODY_MESSAGE },
);

function requireUser(req: Request) {
  if (!req.user) throw new HttpError(401, 'No autenticado');
  return req.user;
}

export function createProfileController(profileService: ProfileService) {
  return {
    async get(req: Request, res: Response): Promise<void> {
      res.status(200).json(await profileService.getProfile(requireUser(req)));
    },

    async saveAddress(req: Request, res: Response): Promise<void> {
      const user = requireUser(req);
      const body: ShippingAddressInput = parseInput(addressBodySchema, req.body);
      const shippingAddress = await profileService.saveAddress(user.id, body);
      res.status(200).json({ shippingAddress });
    },
  };
}
