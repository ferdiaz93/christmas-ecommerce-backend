import { Prisma, type PrismaClient } from '@prisma/client';
import type { ShippingAddressInput, ShippingAddressRecord, ShippingAddressRepository } from '../types';

function toAddress(row: ShippingAddressRecord): ShippingAddressRecord {
  return {
    id: row.id,
    userId: row.userId,
    recipientName: row.recipientName,
    phone: row.phone,
    street: row.street,
    apartment: row.apartment,
    city: row.city,
    province: row.province,
    postalCode: row.postalCode,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Explicit field list so nothing outside ShippingAddressInput is ever written. */
function toData(data: ShippingAddressInput): ShippingAddressInput {
  return {
    recipientName: data.recipientName,
    phone: data.phone,
    street: data.street,
    apartment: data.apartment,
    city: data.city,
    province: data.province,
    postalCode: data.postalCode,
    notes: data.notes,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export function createPrismaShippingAddressRepository(getClient: () => PrismaClient): ShippingAddressRepository {
  return {
    async findByUserId(userId) {
      const row = await getClient().shippingAddress.findUnique({ where: { userId } });
      return row ? toAddress(row) : null;
    },

    async upsertForUser(userId, data) {
      const fields = toData(data);
      try {
        const row = await getClient().shippingAddress.upsert({
          where: { userId },
          create: { userId, ...fields },
          update: fields,
        });
        return toAddress(row);
      } catch (err) {
        // Two concurrent first saves can both try the INSERT; the loser updates the winner's row.
        if (!isUniqueViolation(err)) throw err;
        const row = await getClient().shippingAddress.update({ where: { userId }, data: fields });
        return toAddress(row);
      }
    },
  };
}
