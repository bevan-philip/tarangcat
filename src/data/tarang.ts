// Tarang API adapter. Summary refetches read the current SQLite state after writes.
// Authentication is supplied by the deployment boundary.

import * as Context from 'effect/Context'
import type * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Schema from 'effect/Schema'
import { articleExcerpt } from '../reader/sanitization'
import {
  ArticleId, FeedId, type Follow, type FullPost, Importance, type Post, type StarredPost, type WireArticlePreview, type WireFeed,
  WireArticle, WireArticleState, WireCategories, WireCreated, WireFeedDetail, WireStarred, WireSummary
} from './types'

export type { Follow, Post, StarredPost } from './types'

/** Set at build time (TARANG_API_BASE); '' means same-origin. */
const API_BASE = import.meta.env.TARANG_API_BASE ?? ''

/**
 * Fraidycat's home tab. Feeds without a chosen category are stored in a real Tarang
 * category with this name, so other readers see a named category instead of a blank one.
 */
export const HOME_CATEGORY = '\u{1f3e0}'

// A Schema, so a query can keep it in its results.
export class ApiError extends Schema.TaggedError<ApiError>()('ApiError', {
  reason: Schema.Literals(['Network', 'Timeout', 'Http', 'InvalidResponse']),
  /** HTTP status, or zero when no response arrived. */
  status: Schema.Number,
  message: Schema.String
}) {}

/** What went wrong with a read, for the person looking at the page. */
export function readFailure(what: string, error: ApiError | undefined) {
  return error?.reason === 'InvalidResponse'
    ? `${what} Tarang answered in a form this version of tarangcat does not understand. The browser console has the details.`
    : `${what} Check the connection to Tarang and try again.`
}

// Without a limit, a request that never settles stops the lists refetching and
// leaves a save pending for good. Adding a feed waits for Tarang to discover it.
const TIMEOUT = '30 seconds'
const ADD_TIMEOUT = '2 minutes'

const hasError = Schema.is(Schema.Struct({ error: Schema.String }))

function jsonBody(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

//
// Importance <-> refresh_interval. Fraidycat's five tiers map onto Tarang's per-feed
// refresh_interval (seconds); there is no schema change on the backend for this, it is
// purely an adapter-side convention.
//
const INTERVALS: Record<Importance, number> = {
  0: 300,
  1: 3600,
  7: 21600,
  30: 43200,
  365: 86400
}

// The nearest tier. A tie goes to the more frequent one.
function importanceForInterval(intervalSeconds: number): Importance {
  const distance = (importance: Importance) => Math.abs(intervalSeconds - INTERVALS[importance])
  return Importance.literals.reduce((best, importance) => distance(importance) < distance(best) ? importance : best)
}

function intervalForImportance(importance: Importance): number {
  return INTERVALS[importance]
}

function toPost(article: typeof WireArticlePreview.Type, excerpt: string): Post {
  const publishedAtSeconds = article.published_at ?? article.retrieved_at
  return {
    id: ArticleId.make(String(article.pk)),
    isRead: article.is_read === true,
    isStarred: article.is_starred === true,
    title: article.title?.trim() || '',
    excerpt,
    url: article.url,
    publishedAt: new Date(publishedAtSeconds * 1000)
  }
}

function toFollow(feed: Omit<typeof WireFeed.Type, 'articles'>, posts: readonly Post[]): Follow {
  return {
    id: FeedId.make(String(feed.pk)),
    url: feed.display_url || feed.url,
    feed: feed.url,
    title: feed.name,
    ...(feed.category ? { category: feed.category.name } : {}),
    importance: importanceForInterval(feed.refresh_interval),
    posts
  }
}

/** A bulk change sets one field: the category, or the importance. */
export type FollowChange = { readonly category: string } | { readonly importance: Importance }

export interface FollowDraft {
  /** Website URL when editing; subscription/input URL when adding. */
  url?: string
  title?: string
  category?: string
  importance?: Importance
}

/** Construct the client around injectable HTTP and DOM boundaries, not global test stubs. */
export function makeTarang(request: typeof fetch, excerptOf: typeof articleExcerpt) {
  const send = Effect.fn(function* (path: string, init: RequestInit, mode: 'json' | 'empty', timeout: Duration.Input = TIMEOUT) {
    const operation = `${init.method ?? 'GET'} ${path}`
    // Keep the body read inside the same interruptible region as fetch: aborting
    // after the headers arrive must still cancel an in-progress download.
    const { ok, status, body } = yield* Effect.tryPromise({
      try: async signal => {
        const response = await request(`${API_BASE}${path}`, { ...init, signal })
        // A non-JSON error uses the status line. Missing or malformed JSON on a
        // successful read fails decoding below, never becoming a typed success.
        const body: unknown = response.ok && mode === 'empty'
          ? undefined : await response.json().catch(() => undefined)
        return { ok: response.ok, status: response.status, body }
      },
      catch: cause => new ApiError({ reason: 'Network', status: 0,
        message: cause instanceof Error ? cause.message : `${operation} failed` })
    }).pipe(Effect.timeoutOrElse({
      duration: timeout,
      orElse: () => Effect.fail(new ApiError({ reason: 'Timeout', status: 0, message: 'Tarang did not answer in time.' }))
    }))
    if (!ok) {
      const message = hasError(body) && body.error ? body.error : `${operation} failed with ${status}`
      return yield* Effect.fail(new ApiError({ reason: 'Http', status, message }))
    }
    return { status, body }
  })

  function json<A>(schema: Schema.Decoder<A>, path: string, init: RequestInit = {}, timeout?: Duration.Input) {
    return Effect.gen(function* () {
      const { body, status } = yield* send(path, init, 'json', timeout)
      return yield* Schema.decodeUnknownEffect(schema)(body).pipe(
        // The message says what did not match, for whoever reads the console.
        Effect.tapError(error => Effect.logError(`Invalid response to ${init.method ?? 'GET'} ${path}`, error.message)),
        Effect.mapError(() => new ApiError({ reason: 'InvalidResponse', status,
          message: `Invalid response to ${init.method ?? 'GET'} ${path}` }))
      )
    })
  }

  const write = (path: string, init: RequestInit) => Effect.asVoid(send(path, init, 'empty'))

  const fetchArticle = Effect.fn(function* (id: ArticleId) {
    const article = yield* json(WireArticle, `/tarang/v1/article/${encodeURIComponent(id)}`)
    const { summary } = article
    const content = article.content ?? ''
    const excerpt = article.title?.trim() ? '' : excerptOf(summary, content)
    const post: FullPost = { ...toPost(article, excerpt), content, summary }
    return { post, feedId: FeedId.make(String(article.feed)) }
  })

  // Excerpts of the untitled posts in the last summary, with the text each came
  // from. One is worked out, or its article fetched, once while its post stays
  // in the summary, not on every refresh.
  let excerpts = new Map<number, { readonly summary: string | null, readonly excerpt: string }>()

  const fetchSummary = Effect.fn(function* () {
    const wire = yield* json(WireSummary, '/tarang/v1/summary')
    const kept: typeof excerpts = new Map()
    const missing: Effect.Effect<void>[] = []
    for (const { articles } of wire.feeds) {
      for (const [index, { pk, title, summary }] of articles.entries()) {
        if (title?.trim()) continue
        const known = excerpts.get(pk)
        if (summary?.trim()) {
          kept.set(pk, known?.summary === summary ? known : { summary, excerpt: excerptOf(summary) })
        } else if (index < 10) {
          // Only visible previews are worth a request. Unavailable articles must not hide the feed.
          if (known?.summary === summary) kept.set(pk, known)
          else missing.push(fetchArticle(ArticleId.make(String(pk))).pipe(
            Effect.map(({ post }) => { kept.set(pk, { summary, excerpt: post.excerpt }) }),
            Effect.ignore
          ))
        }
      }
    }
    // Labels are optional, so together they get no longer than one request.
    yield* Effect.all(missing, { concurrency: 6, discard: true }).pipe(Effect.timeoutOption(TIMEOUT))
    excerpts = kept
    const follows: Record<FeedId, Follow> = {}
    for (const feed of wire.feeds) {
      const follow = toFollow(feed, feed.articles.map(article => toPost(article, kept.get(article.pk)?.excerpt ?? '')))
      follows[follow.id] = follow
    }
    return follows
  })

  const updateArticleState = (id: ArticleId, flags: { is_read?: boolean, is_starred?: boolean }) =>
    json(WireArticleState, `/tarang/v1/article/${encodeURIComponent(id)}`, jsonBody('PATCH', flags))

  const fetchStarred = Effect.fn(function* () {
    const articles = yield* json(WireStarred, '/tarang/v1/starred')
    return articles.map((article): StarredPost => ({
      ...toPost({ ...article, pk: article.article_id }, article.title?.trim() ? '' : excerptOf(article.summary)),
      feedTitle: article.feed_name
    }))
  })

  const listCategories = () => json(WireCategories, '/tarang/v1/category')

  const fetchFollow = Effect.fn(function* (id: FeedId): Effect.fn.Return<Follow, ApiError> {
    const { feed } = yield* json(WireFeedDetail, `/tarang/v1/feed/${encodeURIComponent(id)}`)
    const category = feed.category_id == null ? null
      : (yield* listCategories()).find(category => category.pk === feed.category_id) ?? null
    return toFollow({ ...feed, category }, [])
  })

  // A blank category means Home. POST is not idempotent, so on a name conflict
  // look up the existing category; never silently assign an unrelated one.
  function categoryIdForName(value: string | undefined) {
    const name = value?.trim() || HOME_CATEGORY
    return json(WireCreated, `/tarang/v1/category/${encodeURIComponent(name)}`, { method: 'POST' }).pipe(
      Effect.map(created => created.id),
      Effect.catchIf(error => error.status === 409, error => Effect.gen(function* () {
        const categories = yield* listCategories()
        const existing = categories.find(category => category.name === name)
        return existing ? existing.pk : yield* Effect.fail(error)
      }))
    )
  }

  const addFollow = Effect.fn(function* (draft: FollowDraft) {
    const title = draft.title?.trim()
    const categoryId = yield* categoryIdForName(draft.category)
    const created = yield* json(WireCreated, '/tarang/v1/feed', jsonBody('POST', {
      ...(title ? { name: title } : {}),
      url: (draft.url ?? '').trim(),
      discovery: true,
      refresh_interval: intervalForImportance(draft.importance ?? 0),
      category_id: categoryId
    }), ADD_TIMEOUT).pipe(Effect.mapError(error => error.reason !== 'Timeout' ? error : new ApiError({
      reason: 'Timeout', status: 0,
      message: 'Tarang did not answer in time. It may still have added the feed: check the list before saving again.'
    })))
    return FeedId.make(String(created.id))
  })

  const editFollow = Effect.fn(function* (id: FeedId, draft: FollowDraft) {
    // Leave a blank title alone. A blank website URL, in contrast, clears it.
    const title = draft.title?.trim()
    const categoryId = yield* categoryIdForName(draft.category)
    yield* write(`/tarang/v1/feed/${encodeURIComponent(id)}`, jsonBody('PATCH', {
      ...(title ? { name: title } : {}),
      ...(draft.url === undefined ? {} : { display_url: draft.url.trim() }),
      refresh_interval: intervalForImportance(draft.importance ?? 0),
      category_id: categoryId
    }))
  })

  const removeFollow = (id: FeedId) => write(`/tarang/v1/feed/${encodeURIComponent(id)}`, { method: 'DELETE' })

  // Resolve the category once, then PATCH only the requested field on each feed.
  const prepareFollowUpdate = Effect.fn(function* (change: FollowChange) {
    const body = 'category' in change
      ? { category_id: yield* categoryIdForName(change.category) }
      : { refresh_interval: intervalForImportance(change.importance) }
    return (id: FeedId) => write(`/tarang/v1/feed/${encodeURIComponent(id)}`, jsonBody('PATCH', body))
  })

  return {
    fetchSummary, fetchArticle, updateArticleState, fetchStarred, fetchFollow,
    listCategories, addFollow, editFollow, removeFollow, prepareFollowUpdate
  }
}

export class Tarang extends Context.Service<Tarang, ReturnType<typeof makeTarang>>()('tarangcat/Tarang') {}
export const TarangLive = Layer.succeed(Tarang, makeTarang(fetch, articleExcerpt))
