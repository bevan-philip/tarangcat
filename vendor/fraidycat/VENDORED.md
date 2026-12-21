# Vendored Fraidycat v1.1

Tarangcat uses Fraidycat's stylesheet, fonts and images. The original view has been ported to TypeScript and Effect UI under `src/`; no upstream JavaScript is needed at runtime.

| Property | Value |
|---|---|
| Upstream | https://github.com/kickscondor/fraidycat |
| Branch | `v1.1` |
| Commit | `dd011d15c82f6d09e647d5fed016a769e31a681c` |
| Version | 1.1.10 |
| Vendored on | 2026-08-15 |
| Licence | Blue Oak Model License 1.0.0; `LICENSE.md` is copied verbatim. |

The upstream `master` branch contains an incomplete Fraidycat 2 rewrite. Use the pinned v1.1 commit when comparing or updating files. Images are real image files, resolved from upstream Git LFS through `media.githubusercontent.com`.

## Files and modifications

| Local path | Upstream path | Local changes |
|---|---|---|
| `LICENSE.md` | `LICENSE.md` | None. |
| `css/fraidy.scss` | `src/css/fraidy.scss` | None. |
| `fonts/*.woff2` | `src/fonts/*` | None; the four Inria Sans files. The stylesheet never loads upstream's four Signika files, so they are left out. |
| `images/*` | `src/images/*` | None; the ten files the app or `index.html` uses. Upstream's other 15 are left out. |

The layout, age thresholds, importance labels and controls in `src/app/`, `src/components/` and `src/reader/` are adapted from this release. The reader fonts are separately vendored under `vendor/reader-fonts/`.

App-specific style changes belong in `src/styles/overrides.scss`, which compiles after the upstream stylesheet.

## Update the vendored files

1. Fetch the pinned upstream commit into a separate checkout. Resolve Git LFS assets before copying images.
2. Compare the upstream paths listed above with the current vendored files. Copy an upstream font or image only when the app starts using it.
3. Keep the upstream licence and verify fonts and images are binary files, not LFS pointer text.
4. Run `pnpm test`, `pnpm typecheck`, `pnpm build` and `pnpm test:browser`.
5. Update the pinned commit and modification table when the upstream version changes.
