# Architecture

Tarangcat is a TypeScript browser app. `src/main.ts` mounts one persistent
[Effect UI](https://ui.effect.website/) component with `BrowserHost` and provides
the Tarang service to its command layers. Effect UI is experimental; `effect`
is pinned to an exact version. Check the browser suite when upgrading it.
The layout is adapted from Fraidycat v1.1; the upstream stylesheet, fonts and
images are [vendored](../vendor/fraidycat/VENDORED.md).

## Data and ownership

Tarang owns feeds, categories, cached articles and read/star state in SQLite.
`src/data/tarang.ts` exposes interruptible Effect operations. `src/data/types.ts`
decodes the fields the client consumes with Effect Schema. Article timestamps
arrive as Unix seconds and become dates in the model. Invalid responses,
network errors and HTTP failures are typed failures, not successful updates.

`src/app/model.ts` defines the in-memory model and messages. The HTML views in
`src/components/` and `src/reader/` send messages to `src/app/update.ts`, which
returns the next state and any commands to run. The feed summary and the
starred list are Effect UI queries (`src/app/queries.ts`), not model fields:
the query cache fetches, caches and refetches them, and the views read its
results. State that belongs to one page,
such as the reader, a feed form or the bulk panel, lives in the model's `page`,
which each route change replaces. Display preferences persist in the
browser under the existing `tarangcat.settings` key. `src/app/settings.ts`
types them; a stored value that no longer decodes is dropped without losing the
others. Storage failure leaves the settings usable for the session. The
model is not saved into browser history: a reload never restores a copy
that may hold requests the reload abandoned.

The last feed and starred lists read from Tarang are also saved, under keys
prefixed `tarangcat.queries`, for up to seven days. They hold only what
Tarang returned, never an optimistic patch. A reload shows the saved list at
once, marked with the time it was read, and refetches it; a failed refetch
keeps it on screen with the alert. Each build drops lists saved by another,
and storage failure keeps them for the session only. The host builds the
app's query cache from the mount's context, so `src/main.ts` provides the
persistence layer to the mount.

## Navigation and refresh

`src/app/routes.ts` defines the path and query schemas for Effect UI's browser
router. Internal links, Back and Forward update the model without replacing the
document. Direct visits and reloads use the same paths, such as `/view/42`,
`/tag/News?importance=1` and `/add?url=…`; `serve.mjs` serves the application
shell for these routes. Keep its route list in sync when adding pages.
Feed and starred lists are watched only on their pages. They refetch on entry,
every minute while shown, when the tab becomes visible and on window focus.
A failed read keeps the last list on screen with an alert. Tarang's scheduler
fetches the actual feeds independently of the browser.

A feed has one category. Blank categories are saved as the explicit 🏠 category;
older unassigned feeds still appear there without being rewritten. Importance
maps to a refresh interval. Add and edit offer the categories in use, from the
summary query the list already holds, or a fresh read on cold entry. Edit loads feed
metadata directly and resolves an assigned category through `/tarang/v1/category`.
Bulk moves can also target unused categories, from their own query. A failed
reread keeps offering the categories already loaded.

Summary previews show up to ten articles per feed. Missing titles fall back to
safe excerpts, using bounded article requests only when the preview lacks text,
once per article while it stays in a preview.
The [reader](reader.md) loads cached content directly, even for bookmarked
articles outside the summary. A scoped mount renders sanitized HTML. Closing
the reader releases the open article. OPML and activity sparklines remain deferred.

## Concurrency

- Queries stop watching what a page no longer shows, and navigation interrupts
  the feed form's switch read, including pending response bodies, not
  submitted writes.
- Read and star PATCHes queue per article ID. Different articles can update
  independently. Each patches both lists optimistically from issue; the
  cache fetches neither while a patch is pending, and a failure drops it.
  The reader reads its article through a query once per opening, never while
  it is open. Flags a PATCH returns while the reader is open, even during its
  GET, override the query's for that article.
- Writes invalidate the lists they change, which refetch from Tarang once no
  patch is pending on them. Bulk updates resolve the destination once,
  process selected feeds sequentially and leave only failures selected.
  Closing the panel or changing route does not cancel the batch.
