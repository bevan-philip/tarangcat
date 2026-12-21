import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import * as Component from 'effect/ui/Component'
import * as Mount from 'effect/ui/Mount'
import type * as Html from 'effect/ui/html/Html'
import { Msg, type Model } from '../app/model'
import { Route } from '../app/routes'
import type { SettingsChange } from '../app/settings'
import { Post } from '../data/types'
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

const { content, summary, url } = Post.fields
const articleBody = Mount.make('ArticleBody', { args: { content, summary, url } },
  (node: HTMLDivElement, _initial, changes) => Stream.runForEach(changes, body =>
    Effect.sync(() => renderArticle(node, body))
  ).pipe(Effect.as(Component.noop))
)

function loadedArticle(h: Html.H<Msg>, m: Model, title: string, post: Post) {
  const published = post.publishedAt
  return h.div.class('reader-page').children(
    h.header.class('reader-heading').children(
      h.p.class('reader-source').children(title),
      h.h1.attr('tabindex', '-1').onMount(focusTitle()).children(post.title || '(untitled)'),
      h.div.class('reader-meta').onMount(articleEvents()).children(
        starButton(h, m, post),
        Number.isFinite(Number(published)) && h.time.attr('datetime', published.toISOString()).children(
          published.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
        ),
        openOriginal(h, post)
      ),
      articleError(h, m, post.id)
    ),
    h.div.class('reader-content').onMount(articleBody({
      content: post.content, summary: post.summary, url: post.url
    }))
  )
}

export function reader(h: Html.H<Msg>, m: Model) {
  const current = m.reader
  const id = current?.id
  const back = current?.back ?? Route.Home()
  const state = current?.state ?? { _tag: 'Loading', confirmed: null } as const
  const font = m.settings['reader-font'] ?? 'serif'
  const size = m.settings['reader-size'] ?? 'medium'
  const theme = m.settings['mode-theme'] ?? 'auto'
  return h.main.key(`reader-${id}`).class('reader-shell', `reader-font-${font}`, `reader-size-${size}`)
    .attr('data-loaded', state._tag === 'Loaded' ? id : '')
    .on('keydown', ({ key, editable }) => key === 'Escape' && !editable ? Msg.Navigate({ route: back }) : undefined)
    .children(
      h.nav.class('reader-toolbar').attr('aria-label', 'Reader navigation').children(
        h.a.attr('href', Route.print(back)).children(back._tag === 'Starred' ? '← Back to starred articles' : '← Back to feeds'),
        h.div.class('reader-controls').attr('aria-label', 'Reading preferences').children(
          preference(h, 'Font', 'Reader font', fonts, font, value => ({ 'reader-font': value })),
          preference(h, 'Size', 'Reader text size', sizes, size, value => ({ 'reader-size': value })),
          preference(h, 'Appearance', 'Reader appearance', themes, theme,
            value => ({ 'mode-theme': value === 'auto' ? null : value }))
        )
      ),
      state._tag === 'Loaded' ? loadedArticle(h, m, state.title, state.post) : h.div.class('reader-page').children(
        h.h1.attr('tabindex', '-1').onMount(focusTitle())
          .children(state._tag === 'Failed' ? 'Article unavailable' : 'Loading article…'),
        h.p.attr('role', 'status').children(state._tag === 'Failed' ? state.error : 'Fetching cached content from Tarang.'),
        state._tag === 'Failed' && h.button.attr('type', 'button').on('click', Msg.RetryReader()).children('Try again')
      )
    )
}
