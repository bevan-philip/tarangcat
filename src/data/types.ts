import * as Schema from 'effect/Schema'

// Decode only what the client uses. In particular, the feed detail endpoint also
// returns previews, but editing a feed does not depend on their shape.
export const WireCategory = Schema.Struct({ pk: Schema.Int, name: Schema.String })
export type WireCategory = typeof WireCategory.Type
export const WireCategories = Schema.mutable(Schema.Array(WireCategory))
export const WireCreated = Schema.Struct({ id: Schema.Int })

// Tarang sends Unix seconds. Check the JS Date range before converting to millis.
const seconds = Schema.Int.check(Schema.isBetween({ minimum: -8_640_000_000_000, maximum: 8_640_000_000_000 }))
const preview = {
  url: Schema.String,
  title: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
  published_at: Schema.NullOr(seconds),
  retrieved_at: seconds,
  // Older article responses may not have state. A PATCH, however, must confirm both flags.
  is_read: Schema.optionalKey(Schema.Boolean),
  is_starred: Schema.optionalKey(Schema.Boolean)
}
export const WireArticlePreview = Schema.Struct({ pk: Schema.Int, ...preview })
export const WireArticle = Schema.Struct({
  ...WireArticlePreview.fields,
  feed: Schema.Int,
  content: Schema.NullOr(Schema.String)
})
export const WireArticleState = Schema.Struct({
  pk: Schema.optionalKey(Schema.Int),
  is_read: Schema.Boolean,
  is_starred: Schema.Boolean
})
export const WireStarred = Schema.Array(Schema.Struct({
  ...preview,
  article_id: Schema.Int,
  feed_name: Schema.String
}))

const feed = {
  pk: Schema.Int,
  name: Schema.String,
  url: Schema.String,
  display_url: Schema.optionalKey(Schema.NullOr(Schema.String)),
  refresh_interval: Schema.Int
}
export const WireFeed = Schema.Struct({
  ...feed,
  category: Schema.NullOr(WireCategory),
  articles: Schema.Array(WireArticlePreview)
})
export const WireSummary = Schema.Struct({ feeds: Schema.Array(WireFeed) })
export const WireFeedDetail = Schema.Struct({
  feed: Schema.Struct({ ...feed, category_id: Schema.NullOr(Schema.Int) })
})

// Tarang's integer primary keys, as strings. The brands keep feed and article IDs apart.
export const FeedId = Schema.String.pipe(Schema.brand('FeedId'))
export type FeedId = typeof FeedId.Type
export const ArticleId = Schema.String.pipe(Schema.brand('ArticleId'))
export type ArticleId = typeof ArticleId.Type

/** Fraidycat's five follow tiers, from real-time to rarely. Ascending. */
export const Importance = Schema.Literals([0, 1, 7, 30, 365])
export type Importance = typeof Importance.Type

/** Client model: IDs are strings and dates are ready for comparison and display. */
export const Post = Schema.Struct({
  id: ArticleId,
  isRead: Schema.Boolean,
  isStarred: Schema.Boolean,
  title: Schema.String,
  /** Plain text to label an untitled post from; '' when it has a title or no text. */
  excerpt: Schema.String,
  url: Schema.String,
  publishedAt: Schema.Date
})
export type Post = typeof Post.Type

/** A post with the untrusted HTML the reader shows. Lists never hold this. */
export const FullPost = Schema.Struct({
  ...Post.fields,
  content: Schema.String,
  summary: Schema.NullOr(Schema.String)
})
export type FullPost = typeof FullPost.Type

export const StarredPost = Schema.Struct({ ...Post.fields, feedTitle: Schema.String })
export type StarredPost = typeof StarredPost.Type

export const Follow = Schema.Struct({
  id: FeedId,
  /** Human-facing website URL; falls back to the subscription URL (`feed`). */
  url: Schema.String,
  feed: Schema.String,
  title: Schema.String,
  /** Absent when Tarang has no category; shown on the home tab. */
  category: Schema.optionalKey(Schema.String),
  importance: Importance,
  posts: Schema.Array(Post)
})
export type Follow = typeof Follow.Type
