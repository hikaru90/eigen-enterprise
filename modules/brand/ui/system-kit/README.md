# Brand's copies of the showcase components

`/brand/system` (the design system view) shows the chosen style on the app's components. Eight of them
are used nowhere else in Brand: alert, badge, breadcrumb, card, select (+ separator), switch, table and
tabs. They are byte copies of `src/lib/components/ui/<name>` (brand on the SDK, 2026-12-11), with
`$lib/utils.js` read from the SDK's UI kit and the breadcrumb's two strings from Brand's own catalog, so
the SDK kit's vendored reach (scripts/sdk-vendor.mjs, bounded) does not grow by ~50 files for one page.
Keep them in step with the core's when those change (they show what the app's components look like).
