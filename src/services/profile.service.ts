import type {
  AuthUser,
  ShippingAddressInput,
  ShippingAddressRecord,
  ShippingAddressRepository,
} from '../repositories/types';

/** What the client receives: no row id, no userId. */
export interface PublicShippingAddress {
  recipientName: string;
  phone: string;
  street: string;
  apartment: string | null;
  city: string;
  province: string;
  postalCode: string;
  notes: string | null;
  updatedAt: Date;
}

export interface PublicProfile {
  user: AuthUser;
  shippingAddress: PublicShippingAddress | null;
}

export interface ProfileService {
  /** user comes from the session (req.user). */
  getProfile(user: AuthUser): Promise<PublicProfile>;
  /** Creates or replaces the address of the session's user. */
  saveAddress(userId: string, data: ShippingAddressInput): Promise<PublicShippingAddress>;
}

export function toPublicShippingAddress(address: ShippingAddressRecord): PublicShippingAddress {
  return {
    recipientName: address.recipientName,
    phone: address.phone,
    street: address.street,
    apartment: address.apartment,
    city: address.city,
    province: address.province,
    postalCode: address.postalCode,
    notes: address.notes,
    updatedAt: address.updatedAt,
  };
}

export function createProfileService(addresses: ShippingAddressRepository): ProfileService {
  return {
    async getProfile(user) {
      const address = await addresses.findByUserId(user.id);
      return {
        // Explicit fields: never spread a user object that could carry the password hash.
        user: { id: user.id, email: user.email, role: user.role },
        shippingAddress: address ? toPublicShippingAddress(address) : null,
      };
    },

    async saveAddress(userId, data) {
      return toPublicShippingAddress(await addresses.upsertForUser(userId, data));
    },
  };
}
