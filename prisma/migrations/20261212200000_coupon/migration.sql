-- One coupon per cart. The discount is not stored: the API recomputes it from percentOff.
-- Supabase exposes public tables through its Data API, so RLS is enabled with no policies.

CREATE TABLE "Coupon" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "percentOff" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Coupon_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Coupon_code_key" ON "Coupon"("code");

ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_percentOff_check" CHECK ("percentOff" >= 1 AND "percentOff" <= 100);

ALTER TABLE "Cart" ADD COLUMN "couponId" TEXT;

CREATE INDEX "Cart_couponId_idx" ON "Cart"("couponId");

ALTER TABLE "Cart" ADD CONSTRAINT "Cart_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "Coupon"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Coupon" ENABLE ROW LEVEL SECURITY;
