# tarangcat

tarangcat is a [vibe-coded](https://simonwillison.net/2025/Mar/19/vibe-coding/) modification of [Fraidycat v1.1](https://github.com/kickscondor/fraidycat) to use [Tarang](https://github.com/bevan-philip/tarang) as the backend, with some additional features thrown on top to make it more convenient for me to use.

We've also migrated it to [Effect](https://effect.website/) and [Effect UI](https://ui.effect.website/).

Everything here downwards is all LLM-speak. You've been warned.

## Running it

Tarangcat needs a running [Tarang](https://github.com/bevan-philip/tarang) instance. Scripts and the supported Node versions are in [`package.json`](package.json); `TARANG_API_BASE` is explained in [`vite.config.mjs`](vite.config.mjs).

```sh
pnpm install --frozen-lockfile
TARANG_API_BASE=http://127.0.0.1:3000 pnpm dev
```

If the feed list does not load but `/tarang/v1/summary` opens directly on the Tarang origin, check Tarang's CORS policy: it must permit the frontend's origin.

The browser tests also need `pnpm exec playwright install chromium`, or an installed browser named in `PLAYWRIGHT_CHANNEL`.

## Deploying it

It is meant to run on a private network such as a tailnet, with [`serve.mjs`](serve.mjs) serving the build.

- The browser calls Tarang directly, so build with a `TARANG_API_BASE` that browsing devices can reach. `localhost` would mean the browsing device. Leave off any trailing slash and the `/tarang/v1` suffix.
- There is no login, and `serve.mjs` listens on all interfaces. Restrict both its port and Tarang's with the host firewall and the tailnet access policy.
- Another web server must reproduce the route fallback (`appPath`), caching and compression in `serve.mjs`, at the origin root.
- `/add?url=…` works as a bookmarklet target (`Add` in [`src/app/routes.ts`](src/app/routes.ts)). Followed URLs then reach the server, so consider leaving query strings out of access logs.

## Clipping to Obsidian

An article open in the reader gives [Obsidian Web Clipper](https://obsidian.md/clipper) its title, feed name, date and description. The clipper's own `{{url}}` is always the address of the tab, so add a template for tarangcat in the clipper's settings:

1. Duplicate the default template, and move the copy above any other that matches the same pages.
2. Set its trigger to the reader's address on your instance, such as `https://tarangcat.example/view/`.
3. Change the `source` property to `{{meta:property:og:url}}`, the article's original address.

`{{author}}` stays empty, as Tarang does not store authors.

## Changing it

- Effect UI is experimental, so `effect` is pinned to an exact version. Run `pnpm test:browser` when upgrading it.
- A new route in `src/app/routes.ts` also needs adding to `appPath` in `serve.mjs`; a browser test checks that they agree.
- The build adds a content security policy (`contentSecurityPolicy` in [`vite.config.mjs`](vite.config.mjs)). The page can only connect to its own origin and `TARANG_API_BASE`.
- Opening an article's original from the browser's context menu cannot mark it read: the page never sees that navigation. `articleEvents` in [`src/reader/Controls.ts`](src/reader/Controls.ts) handles the clicks it can see.
- OPML and Fraidycat's activity sparklines are deferred, not dropped.
- Where third-party files came from, and how to update them: [Fraidycat](vendor/fraidycat/VENDORED.md), [reader fonts](vendor/reader-fonts/README.md).
