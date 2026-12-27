import * as S from 'effect/Schema'
import * as UiSchema from 'effect/ui/UiSchema'
import { ArticleId, FeedId, Importance } from '../data/types'
import { Route } from './routes'
import { Settings, SettingsChange } from './settings'

export const Draft = S.Struct({
  url: S.String, title: S.String, category: S.String, feed: S.String, importance: Importance
})
const Operation = S.Literals(['importance', 'category', 'delete'])
const Selection = S.Record(FeedId, S.Boolean)
// What a bulk run does to each selected feed.
export const BulkWrite = S.TaggedUnion({ Delete: {}, Move: { category: S.String }, SetImportance: { importance: Importance } })
export type BulkWrite = typeof BulkWrite.Type
export const Bulk = S.Struct({
  category: S.String, frequency: Importance, selected: Selection,
  operation: Operation, importance: Importance, destination: S.String, message: S.String
})
export type Bulk = typeof Bulk.Type
// The two article writes. Marking as read never clears the flag.
export const ArticleWrite = S.TaggedUnion({ MarkRead: {}, SetStar: { starred: S.Boolean } })
export type ArticleWrite = typeof ArticleWrite.Type
const Confirmed = S.Struct({ is_read: S.Boolean, is_starred: S.Boolean })
// The open article comes from its query. Flags Tarang confirmed while the
// reader is open win over the query's, which a PATCH can settle after the GET
// that loaded them. back is the list that opened the article, or null when it was
// opened directly. exit is history when that list is the previous history entry,
// so going back restores its scroll position; otherwise leaving follows a link.
// Going back takes a moment, and leaving marks it so that it happens only once.
const Reader = S.Struct({
  id: ArticleId, back: S.NullOr(Route), exit: S.Literals(['link', 'history', 'leaving']), confirmed: S.NullOr(Confirmed)
})
export type Reader = typeof Reader.Type
// A save outlives the form that started it. Once that form's route is left,
// the save is detached: it still blocks other saves, but its result no longer
// navigates.
const Save = S.Literals(['idle', 'saving', 'detached'])
// A feed form with its draft.
const Editor = S.Struct({ draft: Draft, emojiOpen: S.Boolean })
export type Editor = typeof Editor.Type
// Only an existing feed can be edited or deleted. Delete keeps the draft for its confirmation.
export const FeedWrite = S.TaggedUnion({
  Add: { draft: Draft }, Edit: { id: FeedId, draft: Draft }, Delete: { id: FeedId, draft: Draft }
})
export type FeedWrite = typeof FeedWrite.Type
// The state of the current route's page, reset on every route change. Fetched
// lists live in the queries (queries.ts), not here. Home and Tag share List. Add starts with a prefilled draft. Edit loads its draft first.
const Page = S.TaggedUnion({
  List: { sortOpen: S.Boolean, bulk: S.NullOr(Bulk) },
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
  route: Route, page: Page, settings: Settings,
  // Feeds opened or closed by hand, against the Expand All setting. Kept here so
  // that they outlive the list page, as when an article opens.
  expanded: Selection,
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
  Navigate: { route: Route }, RouteChanged: { route: Route, pushed: S.Boolean },
  Refresh: {},
  // The sort menu toggles its choices. The reader's selects always set them.
  Setting: { change: SettingsChange }, ReaderSetting: { change: SettingsChange }, ToggleSort: {}, ToggleFeed: { id: FeedId },
  RetryReader: {}, LeaveReader: { back: Route }, ArticleOpened: { id: ArticleId },
  WriteArticle: { id: ArticleId, write: ArticleWrite },
  ArticleSaved: { id: ArticleId, result: Confirmed }, ArticleFailed: { id: ArticleId, write: ArticleWrite },
  RetryEdit: {}, EditLoaded: { draft: Draft }, EditFailed: { error: S.String },
  ChangeDraft: {
    url: S.optionalKey(S.String), title: S.optionalKey(S.String), category: S.optionalKey(S.String),
    importance: S.optionalKey(Importance)
  },
  ToggleEmoji: {}, PickEmoji: { value: S.String }, SubmitFeed: {}, DeleteFeed: {},
  FeedSaved: { route: Route }, SaveCancelled: {}, SaveFailed: { message: S.String },
  RetryCategories: {},
  OpenBulk: { category: S.String, frequency: Importance }, CloseBulk: {},
  ChangeBulk: {
    selected: S.optionalKey(Selection), destination: S.optionalKey(S.String),
    operation: S.optionalKey(Operation), importance: S.optionalKey(Importance)
  },
  SelectFeed: { id: FeedId, selected: S.Boolean }, ApplyBulk: {}, BulkCancelled: {},
  BulkFinished: { failed: S.Array(FeedId), message: S.String }
})
export type Msg = typeof Msg.Type
