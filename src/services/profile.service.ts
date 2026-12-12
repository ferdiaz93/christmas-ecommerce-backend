import { HttpError } from '../lib/http-error';
import type { ShippingAddress, UserRecord, UserRepository } from '../repositories/types';

export interface PublicProfile {
  email: string;
  address: ShippingAddress | null;
}

export interface ProfileService {
  get(userId: string): Promise<PublicProfile>;
  updateAddress(userId: string, address: ShippingAddress): Promise<PublicProfile>;
}

function addressOf(user: UserRecord): ShippingAddress | null {
  const { shippingStreet, shippingCity, shippingProvince, shippingPostalCode } = user;
  if (!shippingStreet || !shippingCity || !shippingProvince || !shippingPostalCode) return null;
  return {
    street: shippingStreet,
    city: shippingCity,
    province: shippingProvince,
    postalCode: shippingPostalCode,
  };
}

function toPublic(user: UserRecord): PublicProfile {
  return { email: user.email, address: addressOf(user) };
}

export function createProfileService(users: UserRepository): ProfileService {
  return {
    async get(userId) {
      const user = await users.findById(userId);
      if (!user) throw new HttpError(401, 'No autenticado');
      return toPublic(user);
    },

    async updateAddress(userId, address) {
      const user = await users.updateShippingAddress(userId, address);
      if (!user) throw new HttpError(401, 'No autenticado');
      return toPublic(user);
    },
  };
}
