import { Prisma, type PrismaClient } from '@prisma/client';
import { EmailAlreadyExistsError } from '../errors';
import type { UserRecord, UserRepository } from '../types';

export function createPrismaUserRepository(getClient: () => PrismaClient): UserRepository {
  return {
    findByEmail: (email) => getClient().user.findUnique({ where: { email } }),
    findById: (id) => getClient().user.findUnique({ where: { id } }),
    async create({ email, passwordHash }): Promise<UserRecord> {
      try {
        return await getClient().user.create({ data: { email, passwordHash, role: 'CUSTOMER' } });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw new EmailAlreadyExistsError();
        }
        throw err;
      }
    },
    async deleteById(id) {
      await getClient().user.deleteMany({ where: { id } });
    },
    async updateShippingAddress(id, address) {
      try {
        return await getClient().user.update({
          where: { id },
          data: {
            shippingStreet: address.street,
            shippingCity: address.city,
            shippingProvince: address.province,
            shippingPostalCode: address.postalCode,
          },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') return null;
        throw err;
      }
    },
  };
}
