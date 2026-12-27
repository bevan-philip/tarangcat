// How the model answers messages, without a browser or a view.
import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import * as Router from 'effect/ui/Router'
import * as Story from 'effect/ui/testing/Story'
import { compile } from './compile.mjs'

let App, Msg, Route, commands, ApiError, keepUnchanged
let remove

before(async () => {
  const compiled = await compile('App.ts', 'app/model.ts', 'app/routes.ts', 'app/commands.ts', 'data/tarang.ts', 'app/queries.ts')
  remove = compiled.remove
  const { modules } = compiled
  ;({ App } = modules.App)
  ;({ Msg } = modules.model)
  ;({ Route } = modules.routes)
  ;({ ApiError } = modules.tarang)
  commands = modules.commands
  ;({ keepUnchanged } = modules.queries)
})

after(() => remove?.())

/** @returns {any} Its steps are typed by the component, which is compiled at run time. */
const start = (route, settings = {}) => Story.start(App, { route, settings })
const names = story => story.pending.map(({ command }) => command.name)
const unavailable = () => new ApiError({ reason: 'Http', status: 503, message: 'Unavailable' })

const feed = (id, overrides = {}) => ({
  id, url: `https://example.test/${id}`, feed: `https://example.test/${id}`, title: `Feed ${id}`,
  importance: 0, posts: [], ...overrides
})
const summary = (...feeds) => ({ all: Object.fromEntries(feeds.map(feed => [feed.id, feed])), now: 0 })
const draft = { url: 'https://example.test', title: '', category: '', feed: '', importance: 0 }

test('a save opens the saved feed’s tab, and a second submit is ignored while it runs', () => {
  const story = start(Route.Add({ search: { url: 'https://example.test' } })).keepPending('summary')
  story.send(Msg.SubmitFeed()).keepPending(commands.SaveFeed)
  assert.equal(story.model.save, 'saving')
  story.send(Msg.SubmitFeed())
  assert.deepEqual(names(story), ['SaveFeed'])
  story.resolve(commands.SaveFeed, Msg.FeedSaved({ route: Route.Tag({ params: { tag: 'News' } }) }))
  assert.equal(story.model.save, 'idle')
  assert.equal(story.pending.length, 1)
})

test('a save whose form was left blocks other saves but does not navigate', () => {
  const story = start(Route.Add()).keepPending('summary')
  story.send(Msg.SubmitFeed()).keepPending(commands.SaveFeed)
  story.send(Msg.RouteChanged({ route: Route.Add({ search: { url: 'https://other.test' } }), pushed: true }))
  assert.equal(story.model.save, 'detached')
  story.send(Msg.SubmitFeed())
  assert.deepEqual(names(story), ['SaveFeed'])
  story.resolve(commands.SaveFeed, Msg.FeedSaved({ route: Route.Home() }))
  assert.equal(story.model.save, 'idle')
  assert.deepEqual(names(story), [])
  assert.equal(story.model.page.editor.draft.url, 'https://other.test')
})

test('a failed save keeps the draft and reports the reason', () => {
  const story = start(Route.Add({ search: { url: 'https://example.test' } })).keepPending('summary')
  story.send(Msg.SubmitFeed()).resolve(commands.SaveFeed, Msg.SaveFailed({ message: 'No feed there' }))
  assert.equal(story.model.save, 'idle')
  assert.equal(story.model.page.editor.draft.url, 'https://example.test')
  assert.deepEqual(names(story), ['Alert'])
})

test('a feed that loads after its form was left does not reach the new page', () => {
  const story = start(Route.Edit({ params: { id: '1' } })).keepPending('summary').keepPending(commands.LoadEdit)
  story.send(Msg.RouteChanged({ route: Route.Add(), pushed: true }))
  assert.deepEqual(names(story), [])
  const { page } = story.model
  story.send(Msg.EditLoaded({ draft })).send(Msg.EditFailed({ error: 'Gone' }))
  assert.deepEqual(story.model.page, page)
})

test('opening an unread article marks it read once, and a failure can be retried', () => {
  const story = start(Route.View({ params: { id: '9' } }))
  const post = { id: '9', isRead: false, isStarred: false, title: 'Nine', excerpt: '', url: '', publishedAt: new Date(0), content: '', summary: null }
  story.loaded('article', { post, feed: null })
  const write = { _tag: 'MarkRead' }
  story.expectExact(commands.WriteArticle).fail(commands.WriteArticle, unavailable())
  assert.deepEqual(story.model.articleErrors, { 9: write })
  story.send(Msg.WriteArticle({ id: '9', write }))
  assert.deepEqual(story.model.articleErrors, {})
  story.resolve(commands.WriteArticle, { is_read: true, is_starred: true })
  assert.deepEqual(story.model.page.reader.confirmed, { is_read: true, is_starred: true })
  story.send(Msg.ArticleOpened({ id: '9' })).expectNone()
})

test('a write confirmed for another article leaves the open one alone', () => {
  const story = start(Route.View({ params: { id: '9' } })).keepPending('article')
  story.send(Msg.WriteArticle({ id: '1', write: { _tag: 'SetStar', starred: true } }))
    .resolve(commands.WriteArticle, { is_read: true, is_starred: true })
  assert.equal(story.model.page.reader.confirmed, null)
})

test('a bulk run changes only selected feeds the panel shows, and keeps the failures selected', () => {
  const story = start(Route.Home())
  story.loaded('summary', summary(feed('1'), feed('2'), feed('3', { importance: 7 }), feed('4', { category: 'News' })))
  story.send(Msg.OpenBulk({ category: '🏠', frequency: 0 })).keepPending('categories')
  story.send(Msg.ApplyBulk()).expectNone()
  story.send(Msg.ChangeBulk({ selected: { 1: true, 2: true, 3: true, 4: true }, importance: 30 }))
  story.send(Msg.ApplyBulk()).keepPending(commands.ApplyBulk)
  assert.deepEqual(story.pending[0].command.args, { write: { _tag: 'SetImportance', importance: 30 }, ids: ['1', '2'] })

  // Nothing about the run changes under it, and closing the panel does not allow a second.
  story.send(Msg.ChangeBulk({ selected: {} }))
  assert.equal(story.model.page.bulk.selected[1], true)
  story.resolve(commands.ApplyBulk, Msg.BulkFinished({ failed: ['2'], message: '1 of 2 feeds updated.' }))
  assert.equal(story.model.bulkBusy, false)
  assert.deepEqual(story.model.page.bulk.selected, { 2: true })
})

test('selecting a feed keeps the others selected, and changes nothing during a run', () => {
  const story = start(Route.Home())
  story.loaded('summary', summary(feed('1'), feed('2')))
  story.send(Msg.OpenBulk({ category: '🏠', frequency: 0 })).keepPending('categories')
  story.send(Msg.SelectFeed({ id: '1', selected: true })).send(Msg.SelectFeed({ id: '2', selected: true }))
  assert.deepEqual(story.model.page.bulk.selected, { 1: true, 2: true })
  story.send(Msg.SelectFeed({ id: '1', selected: false }))
  assert.deepEqual(story.model.page.bulk.selected, { 1: false, 2: true })
  story.send(Msg.ApplyBulk()).keepPending(commands.ApplyBulk)
  story.send(Msg.SelectFeed({ id: '1', selected: true }))
  assert.deepEqual(story.model.page.bulk.selected, { 1: false, 2: true })
})

test('a closed bulk panel stays closed until its run finishes', () => {
  const story = start(Route.Home())
  const open = () => Msg.OpenBulk({ category: '🏠', frequency: 0 })
  story.loaded('summary', summary(feed('1')))
  story.send(open()).keepPending('categories')
  story.send(Msg.ChangeBulk({ selected: { 1: true } })).send(Msg.ApplyBulk()).keepPending(commands.ApplyBulk)
  story.send(Msg.CloseBulk()).send(open())
  assert.equal(story.model.page.bulk, null)
  story.resolve(commands.ApplyBulk, Msg.BulkFinished({ failed: [], message: '' }))
  story.send(open())
  assert.notEqual(story.model.page.bulk, null)
})

test('choosing the current setting again clears it from the menu but not from the reader', () => {
  const change = { 'mode-theme': 'dark' }
  const story = start(Route.Settings(), change)
  story.send(Msg.ReaderSetting({ change }))
  assert.deepEqual(story.model.settings, change)
  assert.deepEqual(names(story), ['SaveSettings'])
  story.keepPending(story.pending[0].command)
  story.send(Msg.Setting({ change }))
  assert.deepEqual(story.model.settings, {})
})

test('leaving the reader goes back once to the list that opened it, or follows the link when none did', () => {
  const back = Route.Home()
  const view = Route.View({ params: { id: '1' } })
  const opened = start(back).keepPending('summary')
  opened.send(Msg.RouteChanged({ route: view, pushed: true })).keepPending('article')
  opened.send(Msg.LeaveReader({ back })).keepPending(Router.Back)
  opened.send(Msg.LeaveReader({ back }))
  assert.deepEqual(names(opened).filter(name => name.includes('Router')), ['effect/ui/Router/Back'])

  const direct = start(view).keepPending('article')
  direct.send(Msg.LeaveReader({ back })).keepPending(Router.Push)
  assert.deepEqual(names(direct).filter(name => name.includes('Router')), ['effect/ui/Router/Push'])
})

test('a reread keeps the object of each unchanged feed, and drops removed ones', () => {
  const post = title => ({ id: '9', isRead: false, isStarred: false, title, excerpt: '', url: '', publishedAt: new Date(1000) })
  const before = summary(feed('1', { posts: [post('Same')] }), feed('2', { posts: [post('Old')] }), feed('3')).all
  const after = summary(feed('1', { posts: [post('Same')] }), feed('2', { posts: [post('New')] }), feed('4')).all
  const kept = keepUnchanged(before, after)
  assert.deepEqual(kept, after)
  assert.equal(kept[1], before[1])
  assert.equal(kept[2], after[2])
})
