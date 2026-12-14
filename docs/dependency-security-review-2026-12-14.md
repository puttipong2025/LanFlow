# Dependency security review — 2026-12-14

The release audit found direct Next.js advisories affecting15.5.28. Pin `next` and `eslint-config-next` to15.5.29, the existing major/minor line. The lockfile change is limited to the framework and matching tooling dependency resolution; no forced audit fix, major override, or next-pwa replacement was used.

Primary references: [Next.js15.5.29 release](https://github.com/vercel/next.js/releases/tag/v15.5.29), [Edge HttpOnly cookie disclosure](https://github.com/advisories/GHSA-f3mh-rxg3-f5g2), [self-hosted forwarded response disclosure](https://github.com/advisories/GHSA-pc58-hwjq-p385). The current audit also removed the direct SVG/image-optimization advisory after the patch. This does not assert that every advisory was exploitable on this hosting configuration.

After the patch, `npm audit --omit=dev --json` still reports12 package records:0 critical,4 high,8 moderate. The `next` record now contains only its bundled PostCSS chain; there are no direct Next.js advisory objects in its `via` list. The package count is not an advisory count, and the audit is not clean.

The remaining build-tool exceptions from the November review were rechecked against this checkout:

| Dependency chain | Input boundary and disposition |
| --- | --- |
| Next/PostCSS and source-map-js | Repository CSS/source maps are processed during compilation. Application handlers do not import these parsers or compile uploaded/request-provided CSS or source maps. Keep untrusted CSS/source maps out of the build. |
| next-pwa/Workbox/Rollup/serialize-javascript/glob/brace-expansion/Terser | Repository-controlled PWA configuration, build assets and generated manifests. These chains do not receive application request bodies or user templates through this project's code. |
| Workbox/AJV/fast-uri | Repository configuration validation; no application import supplies untrusted URI documents to this parser. |

Search of `src`, `scripts`, and `next.config.ts` found no application imports of these affected build-tool packages; the only PostCSS references in project scripts copy repository configuration into test harnesses. Recheck these exceptions whenever the dependency chain, build input trust, CSS handling, PWA configuration, or hosting changes. This release revalidates the boundary and supersedes the expired review date in the November note; it does not remove the advisories.

Final post-patch verify/UI results are recorded in `docs/locked-purchase-correction-release-20261214.md`. Production database migrations are independent of this web-only patch.
