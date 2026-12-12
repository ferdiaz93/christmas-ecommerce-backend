-- Supabase exposes every table in the "public" schema through its Data API (PostgREST).
-- Enabling RLS with no policies blocks that API (anon/authenticated roles) completely.
-- The backend is unaffected: Prisma connects as the table owner, which bypasses RLS.
-- Every new table must also get "ENABLE ROW LEVEL SECURITY" in its migration.
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
