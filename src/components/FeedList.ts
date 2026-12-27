// Feed list markup and age thresholds adapted from Fraidycat v1.1 (vendor/fraidycat/LICENSE.md).
import * as Effect from 'effect/Effect'
import * as Component from 'effect/ui/Component'
import * as Mount from 'effect/ui/Mount'
import type * as Html from 'effect/ui/html/Html'
import { type Categories, Importances, visibleCategories } from '../app/categories'
import { WriteArticle } from '../app/commands'
import { type ListPage, Msg, type Model } from '../app/model'
import type { Feeds, SummaryResult } from '../app/queries'
import { categoryOf, categoryRoute, isList, Route } from '../app/routes'
import type { Settings, SettingsChange } from '../app/settings'
import { images, svg } from '../assets'
import { HOME_CATEGORY } from '../data/tarang'
import { type FeedId, Importance, type Follow, type Post } from '../data/types'
import { articleError, articleEvents, articleLink, starButton } from '../reader/Controls'
import { articleLabel } from '../reader/sanitization'
import { bulkFeeds, feedSelection } from './BulkFeeds'
import { refreshAlert } from './RefreshAlert'

function minutesAgo(time: number, now: number) {
  return Math.round(Math.abs(Math.floor(now / 1000) - Math.floor(time / 1000)) / 60)
}

function ageClass(minutes: number) {
  return minutes < 3600 ? 'age-h' : minutes <= 43220 ? 'age-d' : 'age-M'
}

function ageLabel(minutes: number) {
  if (minutes <= 45) return `${minutes || 1}m`
  if (minutes <= 90) return '1h'
  if (minutes <= 1440) return `${Math.round(minutes / 60)}h`
  if (minutes <= 2880) return '1d'
  if (minutes <= 43220) return `${Math.round(minutes / 1440)}d`
  if (minutes <= 86400) return '1M'
  if (minutes <= 525960) return `${Math.round(minutes / 43200)}M`
  if (minutes <= 1051920) return '1Y'
  return `${Math.round(minutes / 525600)}Y`
}

function inCategory(feed: Follow, tag: string) {
  return (feed.category || HOME_CATEGORY) === tag && !!feed.id && !!feed.url
}

// Keep the active frequency pinned even when a bulk edit moves its last feed away.
function frequencyFor(m: Model, all: Feeds): Importance {
  if (isList(m.route) && m.route.search.importance !== undefined) return m.route.search.importance
  const category = categoryOf(m.route)
  const bulk = m.page._tag === 'List' ? m.page.bulk : null
  if (bulk?.category === category) return bulk.frequency
  const used = new Set<Importance>()
  for (const feed of Object.values(all)) if (inCategory(feed, category)) used.add(feed.importance)
  return Importance.literals.find(importance => used.has(importance)) ?? 0
}

export function addLink(m: Model, all: Feeds): string {
  return isList(m.route)
    ? Route.Add.href({ search: { tag: categoryOf(m.route), importance: frequencyFor(m, all) } })
    : Route.Add.href()
}

// Sorted once for each feed object, which every render until the next read shares.
const recent = new WeakMap<Follow, readonly Post[]>()
function recentPosts(feed: Follow): readonly Post[] {
  let posts = recent.get(feed)
  if (!posts) {
    // Sort a copy, preserving Fraidycat's reverse input order for equal timestamps.
    posts = [...feed.posts].reverse().sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime()).slice(0, 10)
    recent.set(feed, posts)
  }
  return posts
}

function latestTime(feed: Follow) {
  return recentPosts(feed)[0]?.publishedAt.getTime() ?? 0
}

type Summary = { readonly all: Feeds, readonly now: number }

function listData(m: Model, all: Feeds, frequency: Importance) {
  const category = categoryOf(m.route)
  const rows: { readonly feed: Follow, readonly time: number }[] = []
  const frequencies = new Set<Importance>([0])
  const latest = new Map<string, number>()
  for (const feed of Object.values(all)) {
    if (feed.importance === 0) {
      const tag = feed.category || HOME_CATEGORY
      let time = latest.get(tag) ?? 0
      for (const post of feed.posts) time = Math.max(time, post.publishedAt.getTime())
      latest.set(tag, time)
    }
    if (!inCategory(feed, category)) continue
    frequencies.add(feed.importance)
    if (feed.importance !== frequency) continue
    rows.push({ feed, time: latestTime(feed) })
  }
  const sort = m.settings['sort-follows']
  rows.sort((a, b) => {
    if (sort === 'title') return (a.feed.title || a.feed.url).localeCompare(b.feed.title || b.feed.url)
    // Tarang has monotonic feed IDs but no subscription timestamp.
    if (sort === 'createdAt') return Number(b.feed.id) - Number(a.feed.id)
    return b.time - a.time || Number(b.feed.id) - Number(a.feed.id)
  })
  return { feeds: rows.map(row => row.feed), frequencies, latest } as const
}

// Scrolling is local to the tab strip. Its observer and press-and-hold timer
// must not keep the strip alive once navigation unmounts it.
const tabScroll = Mount.make('TabScroll', {}, (tabs: HTMLDivElement) =>
  Effect.acquireRelease(Effect.sync(() => {
    const list = tabs.querySelector('ul')!
    const left = tabs.querySelector<HTMLAnchorElement>('.left')!
    const right = tabs.querySelector<HTMLAnchorElement>('.right')!
    const controller = new AbortController()
    const { signal } = controller
    let timer: number | undefined
    const stop = () => window.clearInterval(timer)
    const update = () => {
      left.style.display = list.scrollLeft > 0 ? 'block' : 'none'
      right.style.display = list.scrollLeft + list.clientWidth < list.scrollWidth ? 'block' : 'none'
    }
    const nudge = (arrow: HTMLAnchorElement, step: number) => {
      const move = () => {
        const before = list.scrollLeft
        list.scrollLeft += step
        if (list.scrollLeft === before) stop()
      }
      arrow.addEventListener('pointerdown', event => {
        if (event.button !== 0) return
        stop()
        arrow.setPointerCapture(event.pointerId)
        timer = window.setInterval(move, 50)
        move()
      }, { signal })
      arrow.addEventListener('lostpointercapture', stop, { signal })
      arrow.addEventListener('click', event => {
        event.preventDefault()
        if (event.detail === 0) move()
      }, { signal })
    }
    nudge(left, -30)
    nudge(right, 30)
    list.addEventListener('scroll', update, { signal })
    const resize = new ResizeObserver(update)
    resize.observe(list)
    const changes = new MutationObserver(update)
    changes.observe(list, { childList: true })
    update()
    return () => {
      controller.abort()
      stop()
      resize.disconnect()
      changes.disconnect()
    }
  }), close => Effect.sync(close)).pipe(Effect.as(Component.noop)))

function tabs(h: Html.H<Msg>, m: Model, { all, now }: Summary, latest: Map<string, number>) {
  const category = categoryOf(m.route)
  return h.div.id('tags').onMount(tabScroll()).children(
    h.ul.children(visibleCategories(all).map(tag =>
      h.li.key(tag).class(ageClass(minutesAgo(latest.get(tag) ?? 0, now)), /[\p{L}\p{N}]/u.test(tag) && 'text-category').children(
        h.a.attr('href', Route.print(categoryRoute(tag))).class(tag === category && 'active').children(tag)
      )
    )),
    h.a.class('left').attrs({ href: '#', 'aria-label': 'Scroll categories left' }).children('‹'),
    h.a.class('right').attrs({ href: '#', 'aria-label': 'Scroll categories right' }).children('›')
  )
}

const choices: readonly (readonly [SettingsChange, string, string?])[] = [
  [{ 'sort-follows': null }, 'Recent Posts'],
  [{ 'sort-follows': 'createdAt' }, 'Recently Followed'],
  [{ 'sort-follows': 'title' }, 'A to Z', 'sep'],
  [{ 'mode-expand': 'all' }, 'Expand All'],
  [{ 'mode-theme': 'dark' }, 'Dark Mode', 'dark-mode'],
  [{ 'mode-theme': 'light' }, 'Light Mode', 'light-mode']
]

function chosen(settings: Settings, change: SettingsChange) {
  const current: Record<string, unknown> = settings
  return Object.entries(change).every(([name, value]) => (current[name] ?? null) === value)
}

function sortMenu(h: Html.H<Msg>, m: Model, { sortOpen }: ListPage) {
  return h.div.class('sort', sortOpen && 'show').children(
    h.a.attrs({ href: '#', 'aria-label': 'Sort and display', 'aria-expanded': `${sortOpen}` })
      .on('click', Msg.ToggleSort(), { preventDefault: true }).children(
        h.svg.attrs({ width: '24', height: '24', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
          'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }).children(
          h.path.attr('d', 'M3 6H21M6 12H21M9 18H21')
        )
      ),
    h.div.class('drop').children(h.ul(choices.map(([change, label, css]) =>
      h.li.class(css).children(
        h.a.attr('href', '#').class(chosen(m.settings, change) && 'sel')
          .on('click', Msg.Setting({ change }), { preventDefault: true }).children(label)
      )
    )))
  )
}

function importanceTabs(h: Html.H<Msg>, tag: string, frequency: Importance, available: Set<Importance>) {
  return h.div.id('imps').children(h.ul(Importances.map(([value, label, icon]) =>
    value === frequency ? h.li.class('active').children(`${icon} ${label}`) :
      available.has(value) && h.li(`${icon} `,
        h.a.attr('href', Route.print(categoryRoute(tag, value))).children(label))
  )))
}

// Shown with loading set before src, as the browser starts the request on src.
function favicon(url: string) {
  try { return new URL('/favicon.ico', url).href } catch { return svg.globe }
}

// Image error payloads don't include the target. One capture listener handles
// all current and future favicons without tracking image failures in app state.
const fallbackIcons = Mount.make('FallbackIcons', {}, (list: HTMLOListElement) => {
  function fallback(event: Event) {
    const image = event.target
    if (image instanceof HTMLImageElement && image.classList.contains('favicon') && image.getAttribute('src') !== svg.globe) {
      image.src = svg.globe
    }
  }
  return Effect.acquireRelease(
    Effect.sync(() => list.addEventListener('error', fallback, true)),
    () => Effect.sync(() => list.removeEventListener('error', fallback, true))
  ).pipe(Effect.as(Component.noop))
})

function collapse(h: Html.H<Msg>, id: FeedId, expanded: boolean) {
  const attrs = { width: '16', height: '16', viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }
  return h.a.class('collapse').attrs({ href: '#', 'aria-label': 'Toggle posts', 'aria-expanded': `${expanded}` })
    .on('click', Msg.ToggleFeed({ id }), { preventDefault: true }).children(
      h.span.class('enter').children(h.svg.attrs(attrs).children(h.path.attr('d', 'M3 3L10 9M3 13L10 7'))),
      h.span.class('close').children(h.svg.attrs(attrs).children(h.path.attr('d', 'M0 5L6 13M10 5L4 13')))
    )
}

type Errors = Model['articleErrors']
const noErrors: Errors = {}

// A post's age as its class and label, such as 'age-h 5m'.
function ageOf(post: Post, now: number) {
  const time = post.publishedAt.getTime()
  const minutes = minutesAgo(time, now)
  return `${ageClass(minutes)} ${time ? ageLabel(minutes) : ''}`
}

function postRow(h: Html.H<Msg>, post: Post, age: string, busy: boolean, errors: Errors) {
  const [css, label] = age.split(' ')
  return h.li.key(post.id).class(css).children(
    post.url.startsWith('id:') ? h.span.class('txt').children(articleLabel(post)) : articleLink(h, post, true),
    h.span.class('ago').children(label),
    starButton(h, post, busy),
    articleError(h, errors, post.id, busy)
  )
}

/**
 * One feed, built again only when an argument changes, compared with ===. It must
 * read nothing else, h.isRunning included, or it shows stale state. ages has each recent post's age, and
 * writing the IDs of those with a write pending. selected is null outside bulk mode.
 */
function feedRow(
  h: Html.H<Msg>, feed: Follow, ages: string, expanded: boolean, writing: string, errors: Errors,
  selected: boolean | null, bulkBusy: boolean
) {
  const posts = recentPosts(feed)
  const postAges = ages.split(',')
  const pending = writing.split(' ')
  // The feed is as old as its latest post. One without posts counts as the oldest.
  const [css, label] = posts.length ? postAges[0]!.split(' ') : ['age-M']
  const link = { href: feed.url, rel: 'external' }
  const id = `follow-${feed.id}`
  return h.li.key(id).class(css, selected !== null && 'feed-selectable', selected && 'feed-selected').children(
    selected !== null && feedSelection(h, feed, selected, bulkBusy),
    h.a.attr('name', id),
    h.h3(
      h.a.attrs(link).children(h.img.class('favicon')
        .attrs({ loading: 'lazy', src: favicon(feed.url), width: '20', height: '20' })),
      h.a.class('url').attrs(link).children(feed.title || feed.url),
      label && h.span.class('latest').children(label),
      h.a.class('edit').attrs({ href: Route.Edit.href({ params: { id: feed.id } }), title: 'edit' }).children(h.img.attr('src', images['270f']))
    ),
    h.div.class('extra', expanded ? 'all' : 'trunc').children(
      posts.length > 0 && h.div.class('post').children(
        h.ol.class('title').children(posts.map((post, index) =>
          postRow(h, post, postAges[index]!, pending.includes(post.id), errors))),
        collapse(h, feed.id, expanded)
      )
    )
  )
}

// The ages are text, so that a refresh rebuilds only the rows whose labels moved on.
function rowFor(h: Html.H<Msg>, m: Model, bulk: ListPage['bulk'], feed: Follow, now: number) {
  const posts = recentPosts(feed)
  const ages = posts.map(post => ageOf(post, now)).join()
  const expanded = m.expanded[feed.id] ?? (m.settings['mode-expand'] === 'all')
  const writing = !h.isRunning(WriteArticle) ? ''
    : posts.filter(post => h.isRunning(WriteArticle, { id: post.id })).map(post => post.id).join(' ')
  const errors = posts.some(post => m.articleErrors[post.id]) ? m.articleErrors : noErrors
  const selected = bulk && !!bulk.selected[feed.id]
  return h.lazy(feedRow, feed, ages, expanded, writing, errors, selected, !!bulk && m.bulkBusy)
}

function intro(h: Html.H<Msg>, m: Model, all: Feeds) {
  return h.div.class('intro').children(
    h.h3('Ready?'),
    h.p("Let's get Fraidycat going, yeah?"),
    h.p('Click the ', h.a.class('pink').attrs({ href: addLink(m, all), title: 'Add a Follow' }).children(
      h.img.attrs({ src: svg.add, width: '16' })
    ), ' button to add someone!'),
    h.p(h.em('Hey! Follows added to this ', h.strong('Real-time'), ' page will highlight the tab when there are new posts!'))
  )
}

// The last summary read, or none yet: a failed first read still shows the page and its alert.
export function feedList(
  h: Html.H<Msg>, m: Model, list: ListPage, result: SummaryResult, summary: Summary, categories: Categories
) {
  const { all, now } = summary
  const frequency = frequencyFor(m, all)
  const { feeds, frequencies, latest } = listData(m, all, frequency)
  const bulk = list.bulk?.category === categoryOf(m.route) && list.bulk.frequency === frequency ? list.bulk : null
  return h.div.id('follows').key('follows').onMount(articleEvents()).children(
    tabs(h, m, summary, latest),
    h.div.class('follow-toolbar').children(
      sortMenu(h, m, list),
      importanceTabs(h, categoryOf(m.route), frequency, frequencies),
      bulkFeeds(h, m, bulk, frequency, feeds, categories)
    ),
    refreshAlert(h, result),
    feeds.length > 0 ? h.ol.onMount(fallbackIcons()).children(feeds.map(feed => rowFor(h, m, bulk, feed, now)))
      : bulk ? h.p('No feeds at this frequency.') : result._tag === 'Success' && intro(h, m, all)
  )
}
