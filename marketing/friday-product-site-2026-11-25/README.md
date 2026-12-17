# FRIDAY product website

A three-route product demonstration built in a fresh official Better T Stack Next.js business workspace. The implementation uses local Manrope/Doto fonts, FRIDAY’s exact logo and actual Windows app screenshots from an isolated demo profile.

## Run locally

Use Node.js 24 LTS and npm 12.0.2 (the generated workspace’s packageManager).

```sh
npm ci
npm run check-types
npm run build
npm run dev:web
```

The generated development server defaults to port 3001. In FRIDAY, use the reviewed managed local preview so its server remains owned and stoppable.

Routes: `/`, `/workflow`, `/privacy`; a custom 404 handles unknown routes. Primary calls to action open real routes or download `friday-product-brief.txt`. The walkthrough is explicitly illustrative and performs no desktop commands or model calls. No backend, authentication, email submission, payments, installer download or deployment is configured.

Site source: `apps/web/src/app/`, `apps/web/src/components/product/`, `apps/web/src/product.css`. Fonts, exact license texts, logo, app captures and the downloadable product brief are under `apps/web/public/`. Public asset notes: `/licenses.txt`.

This site is a preview and ships with noindex metadata. Publication requires a separate readiness and legal/content review, production domain metadata and explicit user authorization.

The official generator and page code were run/written through FRIDAY’s real native reviewed actions with Codex assistance. This is not evidence of unassisted FRIDAY model generation. See DEMO-PROVENANCE.md and the repository’s website-sales-demo plan for exact verification and workflow limits.
