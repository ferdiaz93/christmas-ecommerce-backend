-- One shipping address per customer. Checkout copies it into the order at purchase time.
-- Supabase exposes public tables through its Data API, so RLS is enabled with no policies.

CREATE TABLE "ShippingAddress" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "recipientName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "street" TEXT NOT NULL,
    "apartment" TEXT,
    "city" TEXT NOT NULL,
    "province" TEXT NOT NULL,
    "postalCode" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShippingAddress_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ShippingAddress_userId_key" ON "ShippingAddress"("userId");

ALTER TABLE "ShippingAddress" ADD CONSTRAINT "ShippingAddress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ShippingAddress" ADD CONSTRAINT "ShippingAddress_recipientName_check" CHECK (char_length("recipientName") BETWEEN 1 AND 100);
ALTER TABLE "ShippingAddress" ADD CONSTRAINT "ShippingAddress_phone_check" CHECK (char_length("phone") BETWEEN 1 AND 30);
ALTER TABLE "ShippingAddress" ADD CONSTRAINT "ShippingAddress_street_check" CHECK (char_length("street") BETWEEN 1 AND 150);
ALTER TABLE "ShippingAddress" ADD CONSTRAINT "ShippingAddress_apartment_check" CHECK ("apartment" IS NULL OR char_length("apartment") BETWEEN 1 AND 50);
ALTER TABLE "ShippingAddress" ADD CONSTRAINT "ShippingAddress_city_check" CHECK (char_length("city") BETWEEN 1 AND 100);
ALTER TABLE "ShippingAddress" ADD CONSTRAINT "ShippingAddress_province_check" CHECK (char_length("province") BETWEEN 1 AND 100);
ALTER TABLE "ShippingAddress" ADD CONSTRAINT "ShippingAddress_postalCode_check" CHECK (char_length("postalCode") BETWEEN 4 AND 10);
ALTER TABLE "ShippingAddress" ADD CONSTRAINT "ShippingAddress_notes_check" CHECK ("notes" IS NULL OR char_length("notes") BETWEEN 1 AND 300);

ALTER TABLE "ShippingAddress" ENABLE ROW LEVEL SECURITY;
