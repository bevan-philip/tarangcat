# Vendored Fraidycat v1.1

| Property | Value |
|---|---|
| Upstream | https://github.com/kickscondor/fraidycat |
| Branch | `v1.1` (1.1.10) |
| Commit | `dd011d15c82f6d09e647d5fed016a769e31a681c` |
| Vendored on | 2026-08-15 |

Everything here is an unmodified copy: `LICENSE.md` from the upstream root, the rest from the same paths under upstream's `src/`. Keep it that way; style changes belong in [`src/styles/overrides.scss`](../../src/styles/overrides.scss).

Only the fonts and images the app uses are copied. Upstream's Signika files are left out because its own stylesheet never loads them.

The layout, age thresholds, importance labels and controls in `src/app/`, `src/components/` and `src/reader/` are adapted from this release.

## Updating

- Compare against the `v1.1` commit, not upstream `master`, which holds an incomplete Fraidycat 2 rewrite.
- Images are in Git LFS. Resolve them before copying (`media.githubusercontent.com` serves the real files) and check that none is pointer text.
- Update the table above when the commit changes.
