import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as KeyValueStore from 'effect/persistence/KeyValueStore'
import * as AsyncResult from 'effect/reactivity/AsyncResult'
import * as S from 'effect/Schema'
import * as SchemaParser from 'effect/SchemaParser'
import * as SchemaTransformation from 'effect/SchemaTransformation'
import * as Query from 'effect/ui/Query'
import * as QueryPersistence from 'effect/ui/QueryPersistence'
import { ApiError, Tarang } from '../data/tarang'
import { ArticleId, FeedId, Follow, FullPost, Importance, type Post, StarredPost } from '../data/types'

const isFollow = S.is(Follow)
const followJson = S.fromJsonString(S.toCodecJson(Follow))
const encodeFollow = S.encodeSync(followJson)
const checked = new WeakSet<object>()
const encoded = new WeakMap<Follow, string>()

// Starring or reading a post makes Effect check the whole summary and encode it twice,
// to report a patch that is invalid or changed the old value, and saving encodes it
// again. Feeds are never changed in place, so each is checked and encoded only once.
const CheckedFollow = S.declare((value: unknown): value is Follow => {
  if (typeof value !== 'object' || value === null) return false
  if (checked.has(value)) return true
  if (!isFollow(value)) return false
  checked.add(value)
  return true
})
const SavedFollow = S.String.pipe(S.decodeTo(CheckedFollow, SchemaTransformation.transformEffect({
  decode: (text: string) => SchemaParser.decodeUnknownEffect(followJson)(text),
  encode: (follow: Follow) => Effect.sync(() => {
    let text = encoded.get(follow)
    if (text === undefined) encoded.set(follow, text = encodeFollow(follow))
    return text
  })
})))

export const Feeds = S.Record(FeedId, SavedFollow)
export type Feeds = typeof Feeds.Type

/** Set at build time (vite.config.mjs) from the sources, so a deploy drops saved lists. */
declare const __TARANGCAT_BUILD__: string

// Tarang's scheduler fetches the feeds. These reads follow its SQLite state:
// on entry, every minute while shown, when the tab shows again, and after a
// write invalidates them. A write's optimistic patch holds off any fetch
// until the write settles. The last list read is saved in the browser, and a
// reload shows it while it reads Tarang again.
const refetch = { staleTime: 0, refetchInterval: '1 minute', persist: true } as const

/**
 * Saves the lists to localStorage, or for the session only when storage is
 * disabled. A saved list comes back stale: shown at once, then refetched.
 */
export const persistence = QueryPersistence.layerKvs({
  prefix: 'tarangcat.queries', maxAge: '7 days',
  version: typeof __TARANGCAT_BUILD__ === 'undefined' ? undefined : __TARANGCAT_BUILD__
}).pipe(Layer.provide(Layer.suspend(() => {
  try {
    const storage = localStorage
    return KeyValueStore.layerStorage(() => storage)
  } catch {
    return KeyValueStore.layerMemory
  }
})))

/** When this page loaded. A list read before then was restored from storage. */
export const sessionStart = Date.now()

const sameFollow = S.toEquivalence(Follow)

/** The feeds just read, keeping the object of each one that has not changed, so that its row is not rebuilt. */
export function keepUnchanged(before: Feeds, after: Feeds): Feeds {
  return Object.fromEntries(Object.values(after).map(feed => {
    const known = before[feed.id]
    return [feed.id, known && sameFollow(known, feed) ? known : feed]
  }))
}

/** Every feed with its previews, and the time they were read, which ages count from. */
export class Summary extends Query.Service<Summary>()('tarangcat/Summary', {
  success: S.Struct({ all: Feeds, now: S.Number }), error: ApiError, ...refetch
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return () => Effect.gen(function*() {
      const read = yield* api.fetchSummary()
      const before = Option.getOrUndefined(AsyncResult.value(yield* Summary.peek({})))
      const all = before ? keepUnchanged(before.all, read) : read
      return { all, now: yield* Clock.currentTimeMillis }
    })
  }))
}

/**
 * One cached article for the reader, with the feed it came from: from the
 * summary when it holds the feed, otherwise read from Tarang. A missing feed
 * label must not make the article unreadable. Each opening reads it afresh,
 * and nothing rereads it while it is open, since the body can be large.
 */
export class Article extends Query.Service<Article>()('tarangcat/Article', {
  args: { id: ArticleId },
  success: S.Struct({
    post: FullPost,
    feed: S.NullOr(S.Struct({ title: S.String, category: S.optionalKey(S.String), importance: Importance }))
  }),
  error: ApiError, staleTime: 'Infinity', idleTimeToLive: 0
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return ({ id }) => Effect.gen(function*() {
      const { post, feedId } = yield* api.fetchArticle(id)
      const cached = Option.getOrUndefined(AsyncResult.value(yield* Summary.peek({})))?.all[feedId]
      const feed = cached ?? (yield* api.fetchFollow(feedId).pipe(Effect.orElseSucceed(() => null)))
      return { post, feed }
    })
  }))
}

/** Every category, including unused ones, for bulk moves. */
export class Categories extends Query.Service<Categories>()('tarangcat/Categories', {
  success: S.Array(S.String), error: ApiError, staleTime: 0
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return () => api.listCategories().pipe(Effect.map(categories => categories.map(category => category.name)))
  }))
}

export class Starred extends Query.Service<Starred>()('tarangcat/Starred', {
  success: S.Array(StarredPost), error: ApiError, ...refetch
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return () => api.fetchStarred()
  }))
}

/** Changes one post wherever a list shows it, keeping every untouched object. */
export function patchPosts(id: string, change: <A extends Post>(post: A) => A) {
  return [
    Summary.patchAll(summary => {
      const feed = Object.values(summary.all).find(feed => feed.posts.some(post => post.id === id))
      if (!feed) return summary
      const posts = feed.posts.map(post => post.id === id ? change(post) : post)
      return { ...summary, all: { ...summary.all, [feed.id]: { ...feed, posts } } }
    }),
    // Unstarring removes the article from the starred list at once.
    Starred.patchAll(posts => posts.some(post => post.id === id)
      ? posts.map(post => post.id === id ? change(post) : post).filter(post => post.isStarred)
      : posts)
  ]
}

export type SummaryResult = Query.Result<typeof Summary>
export type StarredResult = Query.Result<typeof Starred>
export type CategoriesResult = Query.Result<typeof Categories>
export type ArticleResult = Query.Result<typeof Article>
