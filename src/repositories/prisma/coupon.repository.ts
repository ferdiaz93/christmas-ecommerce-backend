import type { PrismaClient } from '@prisma/client';
import type { CouponRecord, CouponRepository } from '../types';

function toCoupon(coupon: {
  id: string;
  code: string;
  percentOff: number;
  isActive: boolean;
}): CouponRecord {
  return {
    id: coupon.id,
    code: coupon.code,
    percentOff: coupon.percentOff,
    isActive: coupon.isActive,
  };
}

export function createPrismaCouponRepository(getClient: () => PrismaClient): CouponRepository {
  return {
    async findActiveByCode(code) {
      const coupon = await getClient().coupon.findFirst({
        where: { code, isActive: true },
      });
      return coupon ? toCoupon(coupon) : null;
    },

    async findActiveById(id) {
      const coupon = await getClient().coupon.findFirst({
        where: { id, isActive: true },
      });
      return coupon ? toCoupon(coupon) : null;
    },

    async createIfMissing({ code, percentOff }) {
      const coupon = await getClient().coupon.upsert({
        where: { code },
        create: { code, percentOff },
        update: {},
      });
      return toCoupon(coupon);
    },
  };
}
