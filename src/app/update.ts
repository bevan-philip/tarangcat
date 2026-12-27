import * as Option from 'effect/Option'
import * as AsyncResult from 'effect/reactivity/AsyncResult'
import * as Command from 'effect/ui/Command'
import * as Router from 'effect/ui/Router'
import type * as Component from 'effect/ui/Component'
import { HOME_CATEGORY } from '../data/tarang'
import type { ArticleId } from '../data/types'
import { Alert, SaveSettings } from './browser'
import { ApplyBulk, LoadEdit, ReloadArticle, ReloadCategories, ReloadLists, SaveFeed, WriteArticle } from './commands'
import { AppDef } from './definition'
import {
  type ArticleWrite, type Bulk, type BulkWrite, type Editor, editorOf, type FeedWrite, type ListPage, type Model,
  Msg, type Page, type Reader
} from './model'
import type { Feeds } from './queries'
import { isList, Route } from './routes'
import { applySettings } from './settings'

type Step = Component.Step<Model, Msg, never>

// Each with* helper changes its part of the page, or leaves another page alone.
function withEditor(page: Page, change: (editor: Editor) => Editor): Page {
  if (page._tag === 'Add') return { ...page, editor: change(page.editor) }
  if (page._tag === 'Edit' && page.form._tag === 'Ready') return { ...page, form: { ...page.form, editor: change(page.form.editor) } }
  return page
}

function withList(page: Page, change: (list: ListPage) => Page): Page {
  return page._tag === 'List' ? change(page) : page
}

// A null change leaves the reader as it is.
function withReader(page: Page, change: (reader: Reader) => Reader | null): Page {
  const reader = page._tag === 'View' && change(page.reader)
  return reader ? { ...page, reader } : page
}

function pageFor(route: Route, m?: Model, pushed = false): Page {
  switch (route._tag) {
    case 'Home':
    case 'Tag': return { _tag: 'List', sortOpen: false, bulk: null }
    case 'Starred': return { _tag: 'Starred' }
    case 'Settings': return { _tag: 'Settings' }
    case 'View': {
      const back = m && (isList(m.route) || m.route._tag === 'Starred') ? m.route : null
      const exit = back && pushed ? 'history' : 'link'
      return { _tag: 'View', reader: { id: route.params.id, back, exit, confirmed: null } }
    }
    case 'Edit': return { _tag: 'Edit', id: route.params.id, form: { _tag: 'Loading' } }
    case 'Add': {
      const add = route.search
      const draft = {
        url: add.url ?? '', title: add.title ?? '', feed: '', importance: add.importance ?? 0,
        category: add.tag === HOME_CATEGORY ? '' : add.tag ?? ''
      }
      return { _tag: 'Add', editor: { draft, emojiOpen: false } }
    }
  }
}

function routeState(route: Route, m?: Model, pushed = false) {
  const save = m?.save ?? 'idle'
  return {
    route, page: pageFor(route, m, pushed),
    save: save === 'idle' ? save : 'detached' as const
  }
}

export function initialModel(route: Route, settings: Model['settings']): Model {
  return {
    ...routeState(route), settings, expanded: {},
    articleErrors: {}, bulkBusy: false
  }
}

export function loadPage(m: Model) {
  const { page } = m
  switch (page._tag) {
    case 'Edit': return [LoadEdit.make({ id: page.id })]
    // The page's queries load the rest.
    case 'View':
    case 'Add':
    case 'List':
    case 'Starred':
    case 'Settings': return []
  }
}

function writeArticle($: Step, id: ArticleId, write: ArticleWrite) {
  const errors = { ...$.model.articleErrors }
  delete errors[id]
  return $.evolve({ articleErrors: errors }).run(WriteArticle.make({ id, write }).pipe(Command.match({
    onSuccess: result => Msg.ArticleSaved({ id, result }),
    onFailure: () => Msg.ArticleFailed({ id, write })
  })))
}

function settleArticle(m: Model, msg: Extract<Msg, { _tag: 'ArticleSaved' | 'ArticleFailed' }>): Model {
  const { id } = msg
  if (msg._tag === 'ArticleFailed') return { ...m, articleErrors: { ...m.articleErrors, [id]: msg.write } }

  // The lists follow through WriteArticle's patches; the open reader through its model.
  const { result } = msg
  const page = withReader(m.page, reader => reader.id === id ? { ...reader, confirmed: result } : null)
  return { ...m, page }
}

function bulkWrite(bulk: Bulk): BulkWrite {
  switch (bulk.operation) {
    case 'delete': return { _tag: 'Delete' }
    case 'category': return { _tag: 'Move', category: bulk.destination.trim() || HOME_CATEGORY }
    case 'importance': return { _tag: 'SetImportance', importance: bulk.importance }
  }
}

function applyBulk($: Step, all: Feeds) {
  const { page, bulkBusy } = $.model
  if (page._tag !== 'List' || !page.bulk || bulkBusy) return $
  const { bulk } = page
  const ids = Object.values(all).filter(feed => bulk.selected[feed.id] &&
    (feed.category || HOME_CATEGORY) === bulk.category && feed.importance === bulk.frequency).map(feed => feed.id)
  if (!ids.length) return $
  return $.evolve({ bulkBusy: true, page: { ...page, bulk: { ...bulk, message: '' } } })
    .run(ApplyBulk.make({ write: bulkWrite(bulk), ids }))
}

export const update = AppDef.update(($, msg) => {
  const m = $.model
  // The feeds the bulk panel shows.
  const feeds = Option.getOrNull(AsyncResult.value($.queries.summary))?.all ?? null
  switch (msg._tag) {
    case 'Navigate': return $.run(Router.push(Route, msg.route).pipe(Command.asNoop))
    case 'RouteChanged': {
      const next: Model = { ...m, ...routeState(msg.route, m, msg.pushed) }
      return $.set(next).run(Command.interrupt(LoadEdit), ...loadPage(next))
    }
    // Showing the tab again starts a read just before focus asks for one. Leave a
    // read already under way alone, rather than abort it and start over.
    case 'Refresh': {
      const { summary, starred } = $.queries
      return (m.page._tag === 'Starred' ? starred : summary).waiting ? $ : $.run(ReloadLists.make())
    }
    case 'ToggleSort': return $.evolve({ page: withList(m.page, list => ({ ...list, sortOpen: !list.sortOpen })) })
    case 'ToggleFeed': {
      const expanded = m.expanded[msg.id] ?? (m.settings['mode-expand'] === 'all')
      return $.evolve({ expanded: { ...m.expanded, [msg.id]: !expanded } })
    }
    case 'Setting':
    case 'ReaderSetting': {
      const settings = applySettings(m.settings, msg.change, msg._tag === 'Setting')
      const page = withList(m.page, list => ({ ...list, sortOpen: false }))
      const expanded = 'mode-expand' in msg.change ? {} : m.expanded
      return $.evolve({ settings, page, expanded }).run(SaveSettings.make({ settings }))
    }
    case 'RetryReader': return m.page._tag === 'View' ? $.run(ReloadArticle.make({ id: m.page.reader.id })) : $
    case 'LeaveReader': {
      const { page } = m
      if (page._tag !== 'View' || page.reader.exit === 'leaving') return $
      if (page.reader.exit === 'link') return $.run(Router.push(Route, msg.back).pipe(Command.asNoop))
      return $.evolve({ page: { ...page, reader: { ...page.reader, exit: 'leaving' } } })
        .run(Router.Back.make().pipe(Command.asNoop))
    }
    // The article query loads once per opening, so this marks it read once,
    // queued behind any other write for it.
    case 'ArticleOpened': {
      const { page } = m
      const { id } = msg
      if (page._tag !== 'View' || page.reader.id !== id || page.reader.confirmed?.is_read) return $
      return writeArticle($, id, { _tag: 'MarkRead' })
    }
    case 'WriteArticle': return writeArticle($, msg.id, msg.write)
    case 'ArticleFailed':
    case 'ArticleSaved': return $.set(settleArticle(m, msg))
    case 'RetryEdit': {
      if (m.page._tag !== 'Edit' || m.page.form._tag !== 'Failed') return $
      const next: Model = { ...m, page: { ...m.page, form: { _tag: 'Loading' } } }
      return $.set(next).run(...loadPage(next))
    }
    case 'EditFailed': return m.page._tag === 'Edit' && m.page.form._tag === 'Loading'
      ? $.evolve({ page: { ...m.page, form: { _tag: 'Failed', error: msg.error } } }) : $
    case 'EditLoaded': {
      if (m.page._tag !== 'Edit' || m.page.form._tag !== 'Loading') return $
      return $.evolve({ page: { ...m.page, form: { _tag: 'Ready', editor: { draft: msg.draft, emojiOpen: false } } } })
    }
    case 'ChangeDraft': {
      const { _tag, ...patch } = msg
      return $.evolve({ page: withEditor(m.page, editor => ({ ...editor, draft: { ...editor.draft, ...patch } })) })
    }
    case 'ToggleEmoji': return $.evolve({ page: withEditor(m.page, editor => ({ ...editor, emojiOpen: !editor.emojiOpen })) })
    case 'PickEmoji': return $.evolve({ page: withEditor(m.page, editor =>
      ({ ...editor, emojiOpen: false, draft: { ...editor.draft, category: msg.value } })) })
    case 'SubmitFeed':
    case 'DeleteFeed': {
      const editor = editorOf(m.page)
      if (m.save !== 'idle' || !editor) return $
      const { draft } = editor
      const write: FeedWrite | null = m.page._tag === 'Edit'
        ? { _tag: msg._tag === 'DeleteFeed' ? 'Delete' : 'Edit', id: m.page.id, draft }
        : msg._tag === 'SubmitFeed' ? { _tag: 'Add', draft } : null
      if (!write) return $
      return $.evolve({ save: 'saving' }).run(SaveFeed.make({ write }))
    }
    case 'SaveFailed':
    case 'SaveCancelled':
    case 'FeedSaved': {
      const next: Model = { ...m, save: 'idle' }
      if (msg._tag === 'FeedSaved' && m.save === 'saving') return $.set(next).run(Router.push(Route, msg.route).pipe(Command.asNoop))
      if (msg._tag === 'SaveFailed') return $.set(next).run(Alert.make({ message: msg.message }))
      return $.set(next)
    }
    case 'RetryCategories': return $.run(ReloadCategories.make({ every: m.page._tag === 'List' }))
    case 'OpenBulk': {
      if (m.page._tag !== 'List' || m.bulkBusy) return $
      const page: Page = { ...m.page, bulk: {
        category: msg.category, frequency: msg.frequency, selected: {}, operation: 'importance',
        importance: msg.frequency, destination: '', message: ''
      } }
      return $.evolve({ page })
    }
    case 'CloseBulk': return $.evolve({ page: withList(m.page, list => ({ ...list, bulk: null })) })
    case 'ChangeBulk': {
      const { _tag, ...patch } = msg
      return m.bulkBusy ? $ : $.evolve({ page: withList(m.page, list =>
        list.bulk ? { ...list, bulk: { ...list.bulk, ...patch, message: '' } } : list) })
    }
    case 'SelectFeed': return m.bulkBusy ? $ : $.evolve({ page: withList(m.page, list =>
      list.bulk ? { ...list, bulk: { ...list.bulk, selected: { ...list.bulk.selected, [msg.id]: msg.selected }, message: '' } } : list) })
    case 'ApplyBulk': return feeds ? applyBulk($, feeds) : $
    case 'BulkCancelled': return $.evolve({ bulkBusy: false })
    // ApplyBulk invalidated the summary, which refetches with the changes.
    case 'BulkFinished': {
      const selected = Object.fromEntries(msg.failed.map(id => [id, true]))
      const page = withList(m.page, list =>
        list.bulk ? { ...list, bulk: { ...list.bulk, message: msg.message, selected } } : list)
      return $.evolve({ page, bulkBusy: false })
    }
  }
})
