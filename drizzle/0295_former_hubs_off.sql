-- The makers' central hubs moved to eigenEnterprise Cloud on 2026-12-16 (Make a wish board, product
-- signals, module hub, sign-in relay). An install that still has one switched on is the old official
-- board (os.cerberusblue.com): with contribute-hub on, Make a wish takes the install for the central
-- board and shares none of its own wishes with Cloud. Switched off once on every install; their data is
-- kept. Data only (no schema change): the previous release reads the same table and simply sees them off.
UPDATE "kernel_module_activations"
SET "active" = false, "updated_at" = now()
WHERE "module_id" IN ('contribute-hub', 'trace-hub', 'module-hub', 'connect-hub') AND "active" = true;
