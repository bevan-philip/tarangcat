import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import * as Component from 'effect/ui/Component'
import * as Mount from 'effect/ui/Mount'
import type * as Html from 'effect/ui/html/Html'
import * as Option from 'effect/Option'
import * as AsyncResult from 'effect/reactivity/AsyncResult'
import { Msg, type Model, type Reader } from '../app/model'
import type { ArticleResult } from '../app/queries'
import { feedRoute, Route } from '../app/routes'
import type { SettingsChange } from '../app/settings'
import { readFailure } from '../data/tarang'
import { FullPost } from '../data/types'
import { articleError, articleEvents, openOriginal, starButton } from './Controls'
import { renderArticle } from './sanitization'

const fonts = [['serif', 'IBM Plex Serif'], ['sans', 'Inter'], ['mono', 'iA Writer Duospace']] as const
const sizes = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']] as const
const themes = [['auto', 'System'], ['light', 'Light'], ['dark', 'Dark']] as const

function preference<K extends string>(
  h: Html.H<Msg>, label: string, ariaLabel: string, choices: readonly (readonly [K, string])[], selected: K,
  change: (value: K) => SettingsChange
) {
  return h.label(label,
    h.select.attr('aria-label', ariaLabel).value(selected)
      .on('change', ({ value }) => {
        const choice = choices.find(([key]) => key === value)
        if (choice) return Msg.ReaderSetting({ change: change(choice[0]) })
      })
      .children(choices.map(([key, text]) => h.option.attr('value', key).children(text)))
  )
}

// Loading and loaded headings are distinct elements. Neither preferences nor
// read/star updates should reset focus or scroll position after the article opens.
const focusTitle = Mount.make('FocusReaderTitle', {}, (node: HTMLHeadingElement) => Effect.sync(() => {
  window.scrollTo(0, 0)
  node.focus({ preventScroll: true })
  return Component.noop
}))

const { content, summary, url } = FullPost.fields
const articleBody = Mount.make('ArticleBody', { args: { content, summary, url } },
  (node: HTMLDivElement, _initial, changes) => Stream.runForEach(changes, body =>
    Effect.sync(() => renderArticle(node, body))
  ).pipe(Effect.as(Component.noop))
)

function loadedArticle(h: Html.H<Msg>, m: Model, title: string, post: FullPost) {
  const published = post.publishedAt
  return h.div.class('reader-page').children(
    h.header.class('reader-heading').children(
      // Clippers take a lone link beside the heading and a date for the author,
      // so the heading is grouped apart from Open original.
      h.hgroup(
        h.p.class('reader-source').children(title),
        h.h1.attr('tabindex', '-1').onMount(focusTitle()).children(post.title || '(untitled)')
      ),
      h.div.class('reader-meta').onMount(articleEvents()).children(
        starButton(h, post),
        Number.isFinite(Number(published)) && h.time.attr('datetime', published.toISOString()).children(
          published.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
        ),
        openOriginal(h, post)
      ),
      articleError(h, m.articleErrors, post.id)
    ),
    // By role, as the vendored sheet styles every <article> as its own page.
    h.div.class('reader-content').attr('role', 'article').onMount(articleBody({
      content: post.content, summary: post.summary, url: post.url
    }))
  )
}

function failure(result: ArticleResult) {
  const error = Option.getOrUndefined(AsyncResult.error(result))
  return error?.status === 404
    ? 'This article is no longer available in Tarang.'
    : readFailure('The article could not be loaded.', error)
}

export function reader(h: Html.H<Msg>, m: Model, { id, back: from, confirmed }: Reader, result: ArticleResult) {
  const loaded = Option.getOrNull(AsyncResult.value(result))
  const feed = loaded?.feed
  const back = from ?? (feed ? feedRoute(feed) : Route.Home())
  const post = loaded && (confirmed ? { ...loaded.post, isRead: confirmed.is_read, isStarred: confirmed.is_starred } : loaded.post)
  const font = m.settings['reader-font'] ?? 'serif'
  const size = m.settings['reader-size'] ?? 'medium'
  const theme = m.settings['mode-theme'] ?? 'auto'
  return h.main.key(`reader-${id}`).class('reader-shell', `reader-font-${font}`, `reader-size-${size}`)
    .attr('data-loaded', post ? id : '')
    .on('keydown', ({ key, editable }) => key === 'Escape' && !editable ? Msg.LeaveReader({ back }) : undefined)
    .children(
      h.nav.class('reader-toolbar').attr('aria-label', 'Reader navigation').children(
        // Modified clicks keep the link's own behavior, such as opening a tab.
        h.a.attr('href', Route.print(back)).on('click', ({ ctrl, meta, shift, alt }) =>
          ctrl || meta || shift || alt ? undefined : Msg.LeaveReader({ back }), { preventDefault: true }).children(back._tag === 'Starred' ? '← Back to starred articles' : '← Back to feeds'),
        h.div.class('reader-controls').attr('aria-label', 'Reading preferences').children(
          preference(h, 'Font', 'Reader font', fonts, font, value => ({ 'reader-font': value })),
          preference(h, 'Size', 'Reader text size', sizes, size, value => ({ 'reader-size': value })),
          preference(h, 'Appearance', 'Reader appearance', themes, theme,
            value => ({ 'mode-theme': value === 'auto' ? null : value }))
        )
      ),
      post ? loadedArticle(h, m, feed?.title ?? '', post) : h.div.class('reader-page').children(
        h.h1.attr('tabindex', '-1').onMount(focusTitle())
          .children(result._tag === 'Failure' ? 'Article unavailable' : 'Loading article…'),
        h.p.attr('role', 'status').children(result._tag === 'Failure' ? failure(result) : 'Fetching cached content from Tarang.'),
        result._tag === 'Failure' && h.button.attr('type', 'button').disabled(result.waiting)
          .on('click', Msg.RetryReader()).children('Try again')
      )
    )
}
