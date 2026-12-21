import * as Command from 'effect/ui/Command'
import * as Router from 'effect/ui/Router'
import type * as Component from 'effect/ui/Component'
import { HOME_CATEGORY } from '../data/tarang'
import type { Post } from '../data/types'
import { Alert, SaveSettings } from './browser'
import { visibleCategories } from './categories'
import { ApplyBulk, LoadCategories, LoadEdit, LoadReader, Refresh, SaveFeed, WriteArticle } from './commands'
import type { ArticleWrite, Bulk, BulkWrite, Draft, FeedWrite, Model, Msg } from './model'
import { isList, Route } from './routes'
import { applySettings } from './settings'

type Step = Component.Step<Model, Msg, never>

// A write interrupts any stale refresh. Only the last outstanding write restarts
// refresh, and only if the current route displays a list.
function refresh(m: Model) {
  if (!isList(m.route) && m.route._tag !== 'Starred') return []
  if (m.bulkBusy || m.save !== 'idle' || Object.keys(m.articlePending).length) return []
  return [Refresh.make({ starred: m.route._tag === 'Starred' })]
}

// A loaded summary already lists the categories in use.
function usedCategories(m?: Model): Model['categories'] {
  return m?.summaryLoaded ? { _tag: 'Loaded', names: visibleCategories(m.all) } : { _tag: 'Loading', usedOnly: true }
}

function fetchCategories(categories: Model['categories']) {
  return categories?._tag === 'Loading' ? [LoadCategories.make({ usedOnly: categories.usedOnly })] : []
}

function routeState(route: Route, m?: Model) {
  const back = m?.route._tag === 'Starred' ? m.route : null
  const save = m?.save ?? 'idle'
  const add = route._tag === 'Add' ? route.search : null
  return {
    route, refreshState: 'ok' as const, sortOpen: false, expanded: {},
    reader: route._tag === 'View' ? {
      id: route.params.id, back, state: { _tag: 'Loading', confirmed: null } as const
    } : null,
    form: add ? { _tag: 'Ready', draft: {
      url: add.url ?? '', title: add.title ?? '', feed: '', importance: add.importance ?? 0,
      category: add.tag === HOME_CATEGORY ? '' : add.tag ?? ''
    } } as const : route._tag === 'Edit' ? { _tag: 'Loading' } as const : null,
    emojiOpen: false, save: save === 'idle' ? save : 'detached' as const, bulk: null,
    categories: add ? usedCategories(m) : null
  }
}

export function initialModel(route: Route, settings: Model['settings']): Model {
  return {
    ...routeState(route), settings, now: 0, all: {}, summaryLoaded: false, starred: null,
    articlePending: {}, articleErrors: {}, bulkBusy: false
  }
}

export function loadPage(m: Model) {
  switch (m.route._tag) {
    case 'Edit': return [LoadEdit.make({ id: m.route.params.id })]
    case 'Add': return fetchCategories(m.categories)
    case 'View': return [LoadReader.make({ id: m.route.params.id, all: m.all })]
    default: return refresh(m)
  }
}

function changeDraft($: Step, change: (draft: typeof Draft.Type) => typeof Draft.Type, patch: Partial<Model> = {}) {
  const { form } = $.model
  return form?._tag === 'Ready' ? $.evolve({ ...patch, form: { ...form, draft: change(form.draft) } }) : $
}

function writeArticle($: Step, id: string, write: ArticleWrite) {
  const { articlePending, articleErrors } = $.model
  const errors = { ...articleErrors }
  delete errors[id]
  return $.evolve({ articleErrors: errors, articlePending: { ...articlePending, [id]: (articlePending[id] ?? 0) + 1 } })
    .run(Command.interrupt(Refresh), WriteArticle.make({ id, write }))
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

  const { result } = msg
  const apply = <A extends Post>(post: A) => post.id !== id ? post :
    { ...post, isRead: result.is_read, isStarred: result.is_starred }
  let { reader, all } = m
  if (reader?.id === id) {
    const { state } = reader
    if (state._tag === 'Loaded') reader = { ...reader, state: { ...state, post: apply(state.post) } }
    else if (state._tag === 'Loading') reader = { ...reader, state: { ...state, confirmed: result } }
  }
  const source = Object.values(all).find(feed => feed.posts.some(post => post.id === id))
  if (source) all = { ...all, [source.id]: { ...source, posts: source.posts.map(apply) } }
  const starred = m.starred?.map(apply).filter(post => post.isStarred) ?? null
  return { ...m, articlePending, reader, all, starred }
}

function bulkWrite(bulk: typeof Bulk.Type): BulkWrite {
  switch (bulk.operation) {
    case 'delete': return { _tag: 'Delete' }
    case 'category': return { _tag: 'Move', category: bulk.destination.trim() || HOME_CATEGORY }
    case 'importance': return { _tag: 'SetImportance', importance: bulk.importance }
  }
}

function applyBulk($: Step) {
  const { bulk, bulkBusy, all } = $.model
  if (!bulk || bulkBusy) return $
  const ids = Object.keys(bulk.selected).filter(id => {
    const feed = all[id]
    return bulk.selected[id] && feed && (feed.category || HOME_CATEGORY) === bulk.category && feed.importance === bulk.frequency
  })
  if (!ids.length) return $
  return $.evolve({ bulkBusy: true, bulk: { ...bulk, message: '' } })
    .run(Command.interrupt(Refresh), ApplyBulk.make({ write: bulkWrite(bulk), ids }))
}

export function update($: Step, msg: Msg) {
  const m = $.model
  switch (msg._tag) {
    case 'Navigate': return $.run(Router.push(Route, msg.route).pipe(Command.asNoop))
    case 'RouteChanged': {
      const next: Model = { ...m, ...routeState(msg.route, m) }
      return $.set(next).run(Command.interrupt(Refresh), Command.interrupt(LoadReader),
        Command.interrupt(LoadEdit), Command.interrupt(LoadCategories), ...loadPage(next))
    }
    case 'Refresh': return (m.refreshState === 'failed' ? $.evolve({ refreshState: 'retrying' }) : $).run(...refresh(m))
    case 'SummaryLoaded': return $.evolve({ all: msg.all, now: msg.now, summaryLoaded: true, refreshState: 'ok' })
    case 'StarredLoaded': return $.evolve({ starred: msg.posts, refreshState: 'ok' })
    case 'RefreshFailed': return $.evolve({ refreshState: 'failed' })
    case 'ToggleSort': return $.evolve({ sortOpen: !m.sortOpen })
    case 'ToggleFeed': {
      const expanded = m.expanded[msg.id] ?? (m.settings['mode-expand'] === 'all')
      return $.evolve({ expanded: { ...m.expanded, [msg.id]: !expanded } })
    }
    case 'Setting':
    case 'ReaderSetting': {
      const settings = applySettings(m.settings, msg.change, msg._tag === 'Setting')
      return $.evolve({ settings, sortOpen: false, expanded: 'mode-expand' in msg.change ? {} : m.expanded })
        .run(SaveSettings.make({ settings }))
    }
    case 'RetryReader': return m.reader?.state._tag === 'Failed'
      ? $.evolve({ reader: { ...m.reader, state: { _tag: 'Loading', confirmed: null } } }).run(...loadPage(m)) : $
    case 'ReaderFailed': return m.reader?.state._tag === 'Loading'
      ? $.evolve({ reader: { ...m.reader, state: { _tag: 'Failed', error: msg.error } } }) : $
    case 'ReaderLoaded': {
      if (m.reader?.state._tag !== 'Loading') return $
      const { back, state: { confirmed } } = m.reader
      const post = confirmed ? { ...msg.post, isRead: confirmed.is_read, isStarred: confirmed.is_starred } : msg.post
      const next = $.evolve({ reader: { ...m.reader, back: back || msg.back, state: { _tag: 'Loaded', post, title: msg.title } } })
      return post.isRead ? next : writeArticle(next, post.id, { _tag: 'MarkRead' })
    }
    case 'WriteArticle': return writeArticle($, msg.id, msg.write)
    case 'ArticleFailed':
    case 'ArticleSaved': {
      const next = settleArticle(m, msg)
      return $.set(next).run(...refresh(next))
    }
    case 'RetryEdit': return m.form?._tag === 'Failed' ? $.evolve({ form: { _tag: 'Loading' } }).run(...loadPage(m)) : $
    case 'EditFailed': return m.form?._tag === 'Loading' ? $.evolve({ form: { _tag: 'Failed', error: msg.error } }) : $
    case 'EditLoaded': {
      if (m.form?._tag !== 'Loading') return $
      const categories = usedCategories(m)
      return $.evolve({ form: { _tag: 'Ready', draft: msg.draft }, categories }).run(...fetchCategories(categories))
    }
    case 'ChangeDraft': {
      const { _tag, ...patch } = msg
      return changeDraft($, draft => ({ ...draft, ...patch }))
    }
    case 'ToggleEmoji': return $.evolve({ emojiOpen: !m.emojiOpen })
    case 'PickEmoji': return changeDraft($, draft => ({ ...draft, category: msg.value }), { emojiOpen: false })
    case 'SubmitFeed':
    case 'DeleteFeed': {
      if (m.save !== 'idle' || m.form?._tag !== 'Ready') return $
      const { draft } = m.form
      const write: FeedWrite | null = m.route._tag === 'Edit'
        ? { _tag: msg._tag === 'DeleteFeed' ? 'Delete' : 'Edit', id: m.route.params.id, draft }
        : msg._tag === 'SubmitFeed' ? { _tag: 'Add', draft } : null
      if (!write) return $
      return $.evolve({ save: 'saving' }).run(Command.interrupt(Refresh), SaveFeed.make({ write }))
    }
    case 'SaveFailed':
    case 'SaveCancelled':
    case 'FeedSaved': {
      const next: Model = { ...m, save: 'idle' }
      if (msg._tag === 'FeedSaved' && m.save === 'saving') return $.set(next).run(Router.push(Route, msg.route).pipe(Command.asNoop))
      if (msg._tag === 'SaveFailed') return $.set(next).run(Alert.make({ message: msg.message }), ...refresh(next))
      return $.set(next).run(...refresh(next))
    }
    case 'RetryCategories': {
      if (m.categories?._tag !== 'Failed') return $
      const categories = { ...m.categories, _tag: 'Loading' } as const
      return $.evolve({ categories }).run(...fetchCategories(categories))
    }
    case 'CategoriesLoaded': return m.categories?._tag === 'Loading'
      ? $.evolve({ categories: { _tag: 'Loaded', names: msg.names } }) : $
    case 'CategoriesFailed': return m.categories?._tag === 'Loading'
      ? $.evolve({ categories: { ...m.categories, _tag: 'Failed' } }) : $
    case 'OpenBulk': return m.bulkBusy ? $ : $.evolve({
      bulk: { category: msg.category, frequency: msg.frequency, selected: {}, operation: 'importance',
        importance: msg.frequency, destination: '', message: '' },
      categories: { _tag: 'Loading', usedOnly: false }
    }).run(LoadCategories.make({ usedOnly: false }))
    case 'CloseBulk': return $.evolve({ bulk: null, categories: null }).run(Command.interrupt(LoadCategories))
    case 'ChangeBulk': {
      const { _tag, ...patch } = msg
      return m.bulk && !m.bulkBusy ? $.evolve({ bulk: { ...m.bulk, ...patch, message: '' } }) : $
    }
    case 'ApplyBulk': return applyBulk($)
    case 'BulkCancelled': {
      const next = { ...m, bulkBusy: false }
      return $.set(next).run(...refresh(next))
    }
    case 'BulkFinished': {
      const all = { ...m.all }
      const { write } = msg
      for (const id of msg.succeeded) {
        const feed = all[id]
        if (write._tag === 'Delete') delete all[id]
        else if (feed) all[id] = write._tag === 'Move'
          ? { ...feed, category: write.category } : { ...feed, importance: write.importance }
      }
      const selected = Object.fromEntries(msg.failed.map(id => [id, true]))
      const bulk = m.bulk && { ...m.bulk, message: msg.message, selected }
      const next = { ...m, all, bulk, bulkBusy: false }
      return $.set(next).run(...refresh(next))
    }
  }
}
