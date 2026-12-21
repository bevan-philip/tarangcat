import * as S from 'effect/Schema'
import * as UiSchema from 'effect/ui/UiSchema'
import { Follow, Importance, Post, StarredPost } from '../data/types'
import { Route } from './routes'
import { Settings, SettingsChange } from './settings'

export const Draft = S.Struct({
  url: S.String, title: S.String, category: S.String, feed: S.String, importance: Importance
})
const Operation = S.Literals(['importance', 'category', 'delete'])
const Selection = S.Record(S.String, S.Boolean)
// What a bulk run does to each selected feed.
export const BulkWrite = S.TaggedUnion({ Delete: {}, Move: { category: S.String }, SetImportance: { importance: Importance } })
export type BulkWrite = typeof BulkWrite.Type
export const Bulk = S.Struct({
  category: S.String, frequency: Importance, selected: Selection,
  operation: Operation, importance: Importance, destination: S.String, message: S.String
})
// The two article writes. Marking as read never clears the flag.
export const ArticleWrite = S.TaggedUnion({ MarkRead: {}, SetStar: { starred: S.Boolean } })
export type ArticleWrite = typeof ArticleWrite.Type
const Confirmed = S.Struct({ is_read: S.Boolean, is_starred: S.Boolean })
const ReaderState = S.TaggedUnion({
  // A PATCH can settle while the GET for the same article is in flight. Its
  // confirmed flags win over the GET's. A retry after a failure starts a new GET
  // that already sees every settled PATCH, so Failed carries none.
  Loading: { confirmed: S.NullOr(Confirmed) },
  Failed: { error: S.String },
  Loaded: { post: Post, title: S.String }
})
const Reader = S.Struct({ id: S.String, back: S.NullOr(Route), state: ReaderState })
// A save outlives the form that started it. Once that form's route is left,
// the save is detached: it still blocks other saves and refreshes, but its
// result no longer navigates.
const Save = S.Literals(['idle', 'saving', 'detached'])
// Add starts Ready with a prefilled draft. Edit loads its draft first.
const Form = S.TaggedUnion({ Loading: {}, Failed: { error: S.String }, Ready: { draft: Draft } })
// Only an existing feed can be edited or deleted. Delete keeps the draft for its confirmation.
export const FeedWrite = S.TaggedUnion({
  Add: { draft: Draft }, Edit: { id: S.String, draft: Draft }, Delete: { id: S.String, draft: Draft }
})
export type FeedWrite = typeof FeedWrite.Type
const Names = S.Array(S.String)
// The feed form offers the categories in use. Bulk edit offers every category.
const Categories = S.TaggedUnion({
  Loading: { usedOnly: S.Boolean }, Failed: { usedOnly: S.Boolean }, Loaded: { names: Names }
})
// A retry may wait for outstanding writes before it runs, so it stays visible
// until a refresh settles.
const RefreshState = S.Literals(['ok', 'failed', 'retrying'])
const Feeds = S.Record(S.String, Follow)
const Starred = S.Array(StarredPost)
export const Model = S.Struct({
  route: Route, settings: Settings, now: S.Number,
  all: Feeds, summaryLoaded: S.Boolean, starred: S.NullOr(Starred), refreshState: RefreshState,
  sortOpen: S.Boolean, expanded: Selection,
  reader: S.NullOr(Reader),
  articlePending: S.Record(S.String, S.Number),
  // The failed write, by article ID. Try again repeats it.
  articleErrors: S.Record(S.String, ArticleWrite),
  form: S.NullOr(Form), save: Save, emojiOpen: S.Boolean,
  categories: S.NullOr(Categories),
  // bulkBusy outlives the panel, which cannot reopen until the run finishes.
  // An open panel is therefore pending exactly when bulkBusy is set.
  bulk: S.NullOr(Bulk), bulkBusy: S.Boolean
})
export type Model = typeof Model.Type

export const Msg = UiSchema.TaggedEnum({
  Navigate: { route: Route }, RouteChanged: { route: Route },
  Refresh: {}, SummaryLoaded: { all: Feeds, now: S.Number }, StarredLoaded: { posts: Starred }, RefreshFailed: {},
  // The sort menu toggles its choices. The reader's selects always set them.
  Setting: { change: SettingsChange }, ReaderSetting: { change: SettingsChange }, ToggleSort: {}, ToggleFeed: { id: S.String },
  RetryReader: {},
  ReaderLoaded: { post: Post, title: S.String, back: Route }, ReaderFailed: { error: S.String },
  WriteArticle: { id: S.String, write: ArticleWrite },
  ArticleSaved: { id: S.String, result: Confirmed }, ArticleFailed: { id: S.String, write: ArticleWrite },
  RetryEdit: {}, EditLoaded: { draft: Draft }, EditFailed: { error: S.String },
  ChangeDraft: {
    url: S.optionalKey(S.String), title: S.optionalKey(S.String), category: S.optionalKey(S.String),
    importance: S.optionalKey(Importance)
  },
  ToggleEmoji: {}, PickEmoji: { value: S.String }, SubmitFeed: {}, DeleteFeed: {},
  FeedSaved: { route: Route }, SaveCancelled: {}, SaveFailed: { message: S.String },
  RetryCategories: {}, CategoriesLoaded: { names: Names }, CategoriesFailed: {},
  OpenBulk: { category: S.String, frequency: Importance }, CloseBulk: {},
  ChangeBulk: {
    selected: S.optionalKey(Selection), destination: S.optionalKey(S.String),
    operation: S.optionalKey(Operation), importance: S.optionalKey(Importance)
  },
  ApplyBulk: {}, BulkCancelled: {},
  BulkFinished: { write: BulkWrite, succeeded: Names, failed: Names, message: S.String }
})
export type Msg = typeof Msg.Type
