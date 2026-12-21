import * as Option from 'effect/Option'
import * as AsyncResult from 'effect/reactivity/AsyncResult'
import * as Command from 'effect/ui/Command'
import * as Router from 'effect/ui/Router'
import type * as Component from 'effect/ui/Component'
import { HOME_CATEGORY } from '../data/tarang'
import type { ArticleId } from '../data/types'
import { Alert, SaveSettings } from './browser'
import { visibleCategories } from './categories'
import { ApplyBulk, LoadCategories, LoadEdit, LoadReader, ReloadLists, SaveFeed, WriteArticle } from './commands'
import { AppDef } from './definition'
import {
  type ArticleWrite, type Bulk, type BulkWrite, type Categories, type Editor, editorOf, type FeedWrite, type ListPage, type Model,
  type Msg, type Page, type Reader
} from './model'
import type { Feeds } from './queries'
import { Route } from './routes'
import { applySettings } from './settings'

type Step = Component.Step<Model, Msg, never>

// A summary the list page showed already lists the categories in use.
function usedCategories(feeds: Feeds | null): Categories {
  return feeds ? { _tag: 'Loaded', names: visibleCategories(feeds) } : { _tag: 'Loading' }
}

// Feed forms load the categories in use, and the bulk panel every category.
function fetchCategories(page: Page) {
  const categories = categoriesOf(page)
  return categories?._tag === 'Loading' ? [LoadCategories.make({ usedOnly: page._tag !== 'List' })] : []
}

// Only a feed form or an open bulk panel holds categories.
function categoriesOf(page: Page) {
  return page._tag === 'List' ? page.bulk?.categories ?? null : editorOf(page)?.categories ?? null
}

function withCategories(page: Page, categories: Categories): Page {
  if (page._tag === 'List') return page.bulk ? { ...page, bulk: { ...page.bulk, categories } } : page
  return withEditor(page, editor => ({ ...editor, categories }))
}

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

function pageFor(route: Route, m?: Model, feeds: Feeds | null = null): Page {
  switch (route._tag) {
    case 'Home':
    case 'Tag': return { _tag: 'List', sortOpen: false, expanded: {}, bulk: null }
    case 'Starred': return { _tag: 'Starred' }
    case 'Settings': return { _tag: 'Settings' }
    case 'View': {
      const back = m?.route._tag === 'Starred' ? m.route : null
      return { _tag: 'View', reader: { id: route.params.id, back, state: { _tag: 'Loading', confirmed: null } } }
    }
    case 'Edit': return { _tag: 'Edit', id: route.params.id, form: { _tag: 'Loading' } }
    case 'Add': {
      const add = route.search
      const draft = {
        url: add.url ?? '', title: add.title ?? '', feed: '', importance: add.importance ?? 0,
        category: add.tag === HOME_CATEGORY ? '' : add.tag ?? ''
      }
      return { _tag: 'Add', editor: { draft, categories: usedCategories(feeds), emojiOpen: false } }
    }
  }
}

function routeState(route: Route, m?: Model, feeds: Feeds | null = null) {
  const save = m?.save ?? 'idle'
  return {
    route, page: pageFor(route, m, feeds),
    save: save === 'idle' ? save : 'detached' as const
  }
}

export function initialModel(route: Route, settings: Model['settings']): Model {
  return {
    ...routeState(route), settings,
    articlePending: {}, articleErrors: {}, bulkBusy: false
  }
}

export function loadPage(m: Model) {
  const { page } = m
  switch (page._tag) {
    case 'Edit': return [LoadEdit.make({ id: page.id })]
    case 'Add': return fetchCategories(page)
    case 'View': return [LoadReader.make({ id: page.reader.id })]
    // The page's query loads the list.
    case 'List':
    case 'Starred':
    case 'Settings': return []
  }
}

function writeArticle($: Step, id: ArticleId, write: ArticleWrite) {
  const { articlePending, articleErrors } = $.model
  const errors = { ...articleErrors }
  delete errors[id]
  return $.evolve({ articleErrors: errors, articlePending: { ...articlePending, [id]: (articlePending[id] ?? 0) + 1 } })
    .run(WriteArticle.make({ id, write }))
}

function settleArticle(m: Model, msg: Extract<Msg, { _tag: 'ArticleSaved' | 'ArticleFailed' }>): Model {
  const { id } = msg
  const articlePending = { ...m.articlePending }
  const count = (articlePending[id] ?? 1) - 1
  if (count) articlePending[id] = count
  else delete articlePending[id]
  if (msg._tag === 'ArticleFailed') {
    return { ...m, articlePending, articleErrors: { ...m.articleErrors, [id]: msg.write } }
  }

  // The lists follow through WriteArticle's patches; the open reader through its model.
  const { result } = msg
  const page = withReader(m.page, reader => {
    const { state } = reader
    if (reader.id !== id) return null
    if (state._tag === 'Loaded') {
      return { ...reader, state: { ...state, post: { ...state.post, isRead: result.is_read, isStarred: result.is_starred } } }
    }
    return state._tag === 'Loading' ? { ...reader, state: { ...state, confirmed: result } } : null
  })
  return { ...m, articlePending, page }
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
  // The summary as the list showed it, kept for a page that leaves the list.
  const feeds = Option.getOrNull(AsyncResult.value($.queries.summary))?.all ?? null
  switch (msg._tag) {
    case 'Navigate': return $.run(Router.push(Route, msg.route).pipe(Command.asNoop))
    case 'RouteChanged': {
      const next: Model = { ...m, ...routeState(msg.route, m, feeds) }
      return $.set(next).run(Command.interrupt(LoadReader),
        Command.interrupt(LoadEdit), Command.interrupt(LoadCategories), ...loadPage(next))
    }
    case 'Refresh': return $.run(ReloadLists.make())
    case 'ToggleSort': return $.evolve({ page: withList(m.page, list => ({ ...list, sortOpen: !list.sortOpen })) })
    case 'ToggleFeed': return $.evolve({ page: withList(m.page, list => {
      const expanded = list.expanded[msg.id] ?? (m.settings['mode-expand'] === 'all')
      return { ...list, expanded: { ...list.expanded, [msg.id]: !expanded } }
    }) })
    case 'Setting':
    case 'ReaderSetting': {
      const settings = applySettings(m.settings, msg.change, msg._tag === 'Setting')
      const page = withList(m.page, list =>
        ({ ...list, sortOpen: false, expanded: 'mode-expand' in msg.change ? {} : list.expanded }))
      return $.evolve({ settings, page }).run(SaveSettings.make({ settings }))
    }
    case 'RetryReader': {
      const page = withReader(m.page, reader =>
        reader.state._tag === 'Failed' ? { ...reader, state: { _tag: 'Loading', confirmed: null } } : null)
      return page === m.page ? $ : $.evolve({ page }).run(...loadPage(m))
    }
    case 'ReaderFailed': return $.evolve({ page: withReader(m.page, reader =>
      reader.state._tag === 'Loading' ? { ...reader, state: { _tag: 'Failed', error: msg.error } } : null) })
    case 'ReaderLoaded': {
      const { page } = m
      if (page._tag !== 'View') return $
      const { reader } = page
      const { back, state } = reader
      if (state._tag !== 'Loading') return $
      const { confirmed } = state
      const post = confirmed ? { ...msg.post, isRead: confirmed.is_read, isStarred: confirmed.is_starred } : msg.post
      const next = $.evolve({ page: { ...page, reader: {
        ...reader, back: back || msg.back, state: { _tag: 'Loaded', post, title: msg.title }
      } } })
      return post.isRead ? next : writeArticle(next, post.id, { _tag: 'MarkRead' })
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
      const editor = { draft: msg.draft, categories: usedCategories(feeds), emojiOpen: false }
      const page: Page = { ...m.page, form: { _tag: 'Ready', editor } }
      return $.evolve({ page }).run(...fetchCategories(page))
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
    case 'RetryCategories': {
      if (categoriesOf(m.page)?._tag !== 'Failed') return $
      const page = withCategories(m.page, { _tag: 'Loading' })
      return $.evolve({ page }).run(...fetchCategories(page))
    }
    case 'CategoriesLoaded':
    case 'CategoriesFailed': {
      if (categoriesOf(m.page)?._tag !== 'Loading') return $
      return $.evolve({ page: withCategories(m.page, msg._tag === 'CategoriesLoaded'
        ? { _tag: 'Loaded', names: msg.names } : { _tag: 'Failed' }) })
    }
    case 'OpenBulk': {
      if (m.page._tag !== 'List' || m.bulkBusy) return $
      const page: Page = { ...m.page, bulk: {
        category: msg.category, frequency: msg.frequency, selected: {}, operation: 'importance',
        importance: msg.frequency, destination: '', message: '', categories: { _tag: 'Loading' }
      } }
      return $.evolve({ page }).run(...fetchCategories(page))
    }
    case 'CloseBulk': return $.evolve({ page: withList(m.page, list => ({ ...list, bulk: null })) })
      .run(Command.interrupt(LoadCategories))
    case 'ChangeBulk': {
      const { _tag, ...patch } = msg
      return m.bulkBusy ? $ : $.evolve({ page: withList(m.page, list =>
        list.bulk ? { ...list, bulk: { ...list.bulk, ...patch, message: '' } } : list) })
    }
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
