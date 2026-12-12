-- The profile stores the current address. Each order copies it, so a later edit does not rewrite history.
-- Existing orders were created before this column existed, so they keep an empty snapshot.

ALTER TABLE "User" ADD COLUMN "shippingStreet" TEXT;
ALTER TABLE "User" ADD COLUMN "shippingCity" TEXT;
ALTER TABLE "User" ADD COLUMN "shippingProvince" TEXT;
ALTER TABLE "User" ADD COLUMN "shippingPostalCode" TEXT;

ALTER TABLE "User" ADD CONSTRAINT "User_shippingStreet_check" CHECK ("shippingStreet" IS NULL OR char_length(btrim("shippingStreet")) BETWEEN 1 AND 120);
ALTER TABLE "User" ADD CONSTRAINT "User_shippingCity_check" CHECK ("shippingCity" IS NULL OR char_length(btrim("shippingCity")) BETWEEN 1 AND 80);
ALTER TABLE "User" ADD CONSTRAINT "User_shippingProvince_check" CHECK ("shippingProvince" IS NULL OR char_length(btrim("shippingProvince")) BETWEEN 1 AND 80);
ALTER TABLE "User" ADD CONSTRAINT "User_shippingPostalCode_check" CHECK ("shippingPostalCode" IS NULL OR char_length(btrim("shippingPostalCode")) BETWEEN 1 AND 12);

ALTER TABLE "Order" ADD COLUMN "shippingStreet" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Order" ADD COLUMN "shippingCity" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Order" ADD COLUMN "shippingProvince" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Order" ADD COLUMN "shippingPostalCode" TEXT NOT NULL DEFAULT '';

ALTER TABLE "Order" ALTER COLUMN "shippingStreet" DROP DEFAULT;
ALTER TABLE "Order" ALTER COLUMN "shippingCity" DROP DEFAULT;
ALTER TABLE "Order" ALTER COLUMN "shippingProvince" DROP DEFAULT;
ALTER TABLE "Order" ALTER COLUMN "shippingPostalCode" DROP DEFAULT;

ALTER TABLE "Order" ADD CONSTRAINT "Order_shippingStreet_check" CHECK (char_length("shippingStreet") <= 120);
ALTER TABLE "Order" ADD CONSTRAINT "Order_shippingCity_check" CHECK (char_length("shippingCity") <= 80);
ALTER TABLE "Order" ADD CONSTRAINT "Order_shippingProvince_check" CHECK (char_length("shippingProvince") <= 80);
ALTER TABLE "Order" ADD CONSTRAINT "Order_shippingPostalCode_check" CHECK (char_length("shippingPostalCode") <= 12);
