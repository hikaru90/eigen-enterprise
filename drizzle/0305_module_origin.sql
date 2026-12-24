-- Where a company module came from: made on this server (own) or installed from the module store (store). A module
-- from the store never overwrites an own one with the same id, nor the other way around. Every module so far is own.
ALTER TABLE "kernel_modules" ADD COLUMN IF NOT EXISTS "origin" text NOT NULL DEFAULT 'own';
