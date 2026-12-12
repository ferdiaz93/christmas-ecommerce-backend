import type { Request, Response } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http-error';
import { parseInput } from '../lib/validation';
import type { ProfileService } from '../services/profile.service';

const STREET_MESSAGE = 'La calle no es válida';
const CITY_MESSAGE = 'La ciudad no es válida';
const PROVINCE_MESSAGE = 'La provincia no es válida';
const POSTAL_MESSAGE = 'El código postal no es válido';

const STREET_MAX = 120;
const CITY_MAX = 80;
const PROVINCE_MAX = 80;
const POSTAL_MAX = 12;

const addressSchema = z.object({
  street: z
    .string({ error: STREET_MESSAGE })
    .trim()
    .min(1, { error: STREET_MESSAGE })
    .max(STREET_MAX, { error: STREET_MESSAGE }),
  city: z
    .string({ error: CITY_MESSAGE })
    .trim()
    .min(1, { error: CITY_MESSAGE })
    .max(CITY_MAX, { error: CITY_MESSAGE }),
  province: z
    .string({ error: PROVINCE_MESSAGE })
    .trim()
    .min(1, { error: PROVINCE_MESSAGE })
    .max(PROVINCE_MAX, { error: PROVINCE_MESSAGE }),
  postalCode: z
    .string({ error: POSTAL_MESSAGE })
    .trim()
    .min(1, { error: POSTAL_MESSAGE })
    .max(POSTAL_MAX, { error: POSTAL_MESSAGE })
    .regex(/^[A-Za-z0-9 ]+$/, { error: POSTAL_MESSAGE }),
});

function requireUserId(req: Request): string {
  if (!req.user) throw new HttpError(401, 'No autenticado');
  return req.user.id;
}

export function createProfileController(profileService: ProfileService) {
  return {
    async get(req: Request, res: Response): Promise<void> {
      res.status(200).json(await profileService.get(requireUserId(req)));
    },

    async updateAddress(req: Request, res: Response): Promise<void> {
      const address = parseInput(addressSchema, req.body);
      res.status(200).json(await profileService.updateAddress(requireUserId(req), address));
    },
  };
}
