import * as S from 'effect/Schema'
import * as UiSchema from 'effect/ui/UiSchema'
import { ArticleId, FeedId, Follow, Importance, Post, StarredPost } from '../data/types'
import { Route } from './routes'
import { Settings, SettingsChange } from './settings'

export const Draft = S.Struct({
  url: S.String, title: S.String, category: S.String, feed: S.String, importance: Importance
})
const Operation = S.Literals(['importance', 'category', 'delete'])
const Selection = S.Record(FeedId, S.Boolean)
const Names = S.Array(S.String)
const Categories = S.TaggedUnion({ Loading: {}, Failed: {}, Loaded: { names: Names } })
export type Categories = typeof Categories.Type
// What a bulk run does to each selected feed.
export const BulkWrite = S.TaggedUnion({ Delete: {}, Move: { category: S.String }, SetImportance: { importance: Importance } })
export type BulkWrite = typeof BulkWrite.Type
// The bulk panel offers every category.
export const Bulk = S.Struct({
  category: S.String, frequency: Importance, selected: Selection,
  operation: Operation, importance: Importance, destination: S.String, message: S.String,
  categories: Categories
})
export type Bulk = typeof Bulk.Type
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
const Reader = S.Struct({ id: ArticleId, back: S.NullOr(Route), state: ReaderState })
export type Reader = typeof Reader.Type
// A save outlives the form that started it. Once that form's route is left,
// the save is detached: it still blocks other saves and refreshes, but its
// result no longer navigates.
const Save = S.Literals(['idle', 'saving', 'detached'])
// A feed form with its draft. It offers the categories in use.
const Editor = S.Struct({ draft: Draft, categories: Categories, emojiOpen: S.Boolean })
export type Editor = typeof Editor.Type
// Only an existing feed can be edited or deleted. Delete keeps the draft for its confirmation.
export const FeedWrite = S.TaggedUnion({
  Add: { draft: Draft }, Edit: { id: FeedId, draft: Draft }, Delete: { id: FeedId, draft: Draft }
})
export type FeedWrite = typeof FeedWrite.Type
// A retry may wait for outstanding writes before it runs, so it stays visible
// until a refresh settles.
const RefreshState = S.Literals(['ok', 'failed', 'retrying'])
const Feeds = S.Record(FeedId, Follow)
const Starred = S.Array(StarredPost)
// The state of the current route's page, reset on every route change. Home and
// Tag share List. Add starts with a prefilled draft. Edit loads its draft first.
const Page = S.TaggedUnion({
  List: { sortOpen: S.Boolean, expanded: Selection, bulk: S.NullOr(Bulk) },
  Starred: {},
  Settings: {},
  View: { reader: Reader },
  Add: { editor: Editor },
  Edit: { id: FeedId, form: S.TaggedUnion({ Loading: {}, Failed: { error: S.String }, Ready: { editor: Editor } }) }
})
export type Page = typeof Page.Type
export type ListPage = Extract<Page, { _tag: 'List' }>
export type FormPage = Extract<Page, { _tag: 'Add' | 'Edit' }>
export const Model = S.Struct({
  route: Route, page: Page, settings: Settings, now: S.Number,
  all: Feeds, summaryLoaded: S.Boolean, starred: S.NullOr(Starred), refreshState: RefreshState,
  articlePending: S.Record(ArticleId, S.Number),
  // The failed write, by article ID. Try again repeats it.
  articleErrors: S.Record(ArticleId, ArticleWrite),
  save: Save,
  // bulkBusy outlives the panel, which cannot reopen until the run finishes.
  // An open panel is therefore pending exactly when bulkBusy is set.
  bulkBusy: S.Boolean
})
export type Model = typeof Model.Type

/** The open feed form, if the page has one ready. */
export function editorOf(page: Page): Editor | null {
  if (page._tag === 'Add') return page.editor
  return page._tag === 'Edit' && page.form._tag === 'Ready' ? page.form.editor : null
}

export const Msg = UiSchema.TaggedEnum({
  Navigate: { route: Route }, RouteChanged: { route: Route },
  Refresh: {}, SummaryLoaded: { all: Feeds, now: S.Number }, StarredLoaded: { posts: Starred }, RefreshFailed: {},
  // The sort menu toggles its choices. The reader's selects always set them.
  Setting: { change: SettingsChange }, ReaderSetting: { change: SettingsChange }, ToggleSort: {}, ToggleFeed: { id: FeedId },
  RetryReader: {},
  ReaderLoaded: { post: Post, title: S.String, back: Route }, ReaderFailed: { error: S.String },
  WriteArticle: { id: ArticleId, write: ArticleWrite },
  ArticleSaved: { id: ArticleId, result: Confirmed }, ArticleFailed: { id: ArticleId, write: ArticleWrite },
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
  BulkFinished: { write: BulkWrite, succeeded: S.Array(FeedId), failed: S.Array(FeedId), message: S.String }
})
export type Msg = typeof Msg.Type
