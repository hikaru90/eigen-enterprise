# Ports (types only)

One file per provider module, `<provider-id>.ts`: the TypeScript types of the ports it provides (`<provider-id>.<name>`, plan/phase-module-releases.md §11), so provider and consumer compile against one interface without importing each other. Types only: no runtime code here (the registry is `src/lib/module-host/ports.ts`).
