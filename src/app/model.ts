import * as S from 'effect/Schema'
import * as UiSchema from 'effect/ui/UiSchema'
import { Follow, Post, StarredPost } from '../data/types'
import { Route } from './routes'

export const Settings = S.Record(S.String, S.String)
export const Draft = S.Struct({
  url: S.String, title: S.String, category: S.String, feed: S.String, importance: S.Number
})
const Operation = S.Literals(['importance', 'category', 'delete'])
const Selection = S.Record(S.String, S.Boolean)
export const Bulk = S.Struct({
  category: S.String, frequency: S.Number, selected: Selection,
  operation: Operation, importance: S.Number, destination: S.String,
  pending: S.Boolean, message: S.String
})
export const Flags = S.Struct({ is_read: S.optionalKey(S.Boolean), is_starred: S.optionalKey(S.Boolean) })
const Confirmed = S.Struct({ is_read: S.Boolean, is_starred: S.Boolean })
const Reader = S.Struct({
  id: S.String, post: S.NullOr(Post), title: S.String, back: S.String, error: S.NullOr(S.String),
  // Only needed while a GET can race a PATCH for the same open article.
  confirmed: S.NullOr(Confirmed)
})
const Feeds = S.Record(S.String, Follow)
const Starred = S.Array(StarredPost)
const Names = S.Array(S.String)
export const Model = S.Struct({
  route: Route, settings: Settings, now: S.Number,
  all: Feeds, summaryLoaded: S.Boolean, starred: S.NullOr(Starred), refreshError: S.NullOr(S.String),
  sortOpen: S.Boolean, expanded: Selection,
  reader: S.NullOr(Reader), readerReturn: S.String,
  articlePending: S.Record(S.String, S.Number),
  articleErrors: S.Record(S.String, S.Struct({ flags: Flags, message: S.String })),
  draft: S.NullOr(Draft), saving: S.Boolean, saveHere: S.Boolean, editError: S.NullOr(S.String), emojiOpen: S.Boolean,
  categories: S.NullOr(Names), categoryError: S.NullOr(S.String),
  bulk: S.NullOr(Bulk), bulkBusy: S.Boolean
})
export type Model = typeof Model.Type

const setting = { name: S.String, value: S.String }
export const Msg = UiSchema.TaggedEnum({
  Navigate: { path: S.String }, RouteChanged: { route: Route },
  Refresh: {}, SummaryLoaded: { all: Feeds, now: S.Number }, StarredLoaded: { posts: Starred }, RefreshFailed: {},
  Setting: setting, ReaderSetting: setting, ToggleSort: {}, ToggleFeed: { id: S.String },
  OpenArticle: { id: S.String, back: S.String }, RetryReader: {},
  ReaderLoaded: { post: Post, title: S.String, back: S.String }, ReaderFailed: { error: S.String },
  WriteArticle: { id: S.String, flags: Flags },
  ArticleSaved: { id: S.String, result: Confirmed }, ArticleFailed: { id: S.String, flags: Flags },
  RetryEdit: {}, EditLoaded: { draft: Draft }, EditFailed: { error: S.String },
  ChangeDraft: {
    url: S.optionalKey(S.String), title: S.optionalKey(S.String), category: S.optionalKey(S.String),
    importance: S.optionalKey(S.Number)
  },
  ToggleEmoji: {}, PickEmoji: { value: S.String }, SubmitFeed: {}, DeleteFeed: {},
  FeedSaved: { path: S.String }, SaveCancelled: {}, SaveFailed: { message: S.String },
  RetryCategories: {}, CategoriesLoaded: { names: Names }, CategoriesFailed: {},
  OpenBulk: { category: S.String, frequency: S.Number }, CloseBulk: {},
  ChangeBulk: {
    selected: S.optionalKey(Selection), destination: S.optionalKey(S.String),
    operation: S.optionalKey(Operation), importance: S.optionalKey(S.Number)
  },
  ApplyBulk: {}, BulkCancelled: {},
  BulkFinished: { bulk: Bulk, succeeded: Names, failed: Names, message: S.String }
})
export type Msg = typeof Msg.Type
