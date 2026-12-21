import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import * as Query from 'effect/ui/Query'
import { ApiError, Tarang } from '../data/tarang'
import { FeedId, Follow, type Post, StarredPost } from '../data/types'

export const Feeds = S.Record(FeedId, Follow)
export type Feeds = typeof Feeds.Type

// Tarang's scheduler fetches the feeds. These reads follow its SQLite state:
// on entry, every minute while shown, when the tab shows again, and after a
// write invalidates them. A write's optimistic patch holds off any fetch
// until the write settles.
const refetch = { staleTime: 0, refetchInterval: '1 minute' } as const

/** Every feed with its previews, and the time they were read, which ages count from. */
export class Summary extends Query.Service<Summary>()('tarangcat/Summary', {
  success: S.Struct({ all: Feeds, now: S.Number }), error: ApiError, ...refetch
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return () => Effect.gen(function*() {
      const all = yield* api.fetchSummary()
      return { all, now: yield* Clock.currentTimeMillis }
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
