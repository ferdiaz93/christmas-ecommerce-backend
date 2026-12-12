-- One free-text review per customer and product. The API never returns userId.
-- Supabase exposes public tables through its Data API, so RLS is enabled with no policies.

CREATE TABLE "Review" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Review_userId_productId_key" ON "Review"("userId", "productId");

CREATE INDEX "Review_productId_createdAt_idx" ON "Review"("productId", "createdAt");

ALTER TABLE "Review" ADD CONSTRAINT "Review_body_check" CHECK (char_length(btrim("body")) BETWEEN 1 AND 500 AND "body" = btrim("body"));

ALTER TABLE "Review" ADD CONSTRAINT "Review_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Review" ADD CONSTRAINT "Review_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Review" ENABLE ROW LEVEL SECURITY;
