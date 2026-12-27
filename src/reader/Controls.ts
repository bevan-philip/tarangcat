import * as Effect from 'effect/Effect'
import * as Queue from 'effect/Queue'
import * as Stream from 'effect/Stream'
import * as Mount from 'effect/ui/Mount'
import type * as Html from 'effect/ui/html/Html'
import { Msg, type Model } from '../app/model'
import { WriteArticle } from '../app/commands'
import { Route } from '../app/routes'
import { ArticleId, type Post } from '../data/types'
import { articleLabel, safeUrl } from './sanitization'

export function starButton(h: Html.H<Msg>, post: Post, busy = h.isRunning(WriteArticle, { id: post.id })) {
  const action = post.isStarred ? 'Unstar' : 'Star'
  return h.button.class('article-star').attrs({
    type: 'button', title: `${action} article`,
    'aria-label': `${action} ${articleLabel(post)}`,
    'aria-pressed': post.isStarred ? 'true' : 'false'
  }).disabled(busy)
    .on('click', Msg.WriteArticle({ id: post.id, write: { _tag: 'SetStar', starred: !post.isStarred } }))
    .children(post.isStarred ? '★' : '☆')
}

export function articleError(
  h: Html.H<Msg>, errors: Model['articleErrors'], id: ArticleId, busy = h.isRunning(WriteArticle, { id })
) {
  const write = errors[id]
  return write && h.span.class('article-error').attr('role', 'alert').children(
    write._tag === 'MarkRead' ? 'Could not mark this article as read.' : 'Could not save this article’s star.', ' ',
    h.button.attr('type', 'button').disabled(busy)
      .on('click', Msg.WriteArticle({ id, write })).children('Try again')
  )
}

// HTML's click event has no auxclick counterpart. Delegate both to one scoped
// listener pair per list, leaving modified clicks and Open original native.
export const articleEvents = Mount.makeStream('ArticleEvents', {}, (node: HTMLElement) =>
  Stream.callback<Msg>(queue => {
    const activate = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return
      const link = event.target.closest<HTMLAnchorElement>('a[data-article]')
      if (!link) return
      const { article, read } = link.dataset
      if (!article) return
      const id = ArticleId.make(article)
      if (event.type === 'auxclick') {
        if (event.button !== 1) return
      } else if (link.classList.contains('article-link')) {
        if (event.defaultPrevented || event.button !== 0) return
        if (!(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) {
          event.preventDefault()
          Queue.offerUnsafe(queue, Msg.Navigate({ route: Route.View({ params: { id } }) }))
          return
        }
      }
      if (!read) Queue.offerUnsafe(queue, Msg.WriteArticle({ id, write: { _tag: 'MarkRead' } }))
    }
    return Effect.acquireRelease(
      Effect.sync(() => {
        node.addEventListener('click', activate)
        node.addEventListener('auxclick', activate)
      }),
      () => Effect.sync(() => {
        node.removeEventListener('click', activate)
        node.removeEventListener('auxclick', activate)
      })
    )
  })
)

// The list's expanded and truncated modes show or hide the trailing <s>.
const maxLength = 60, minLength = 24
const titleBreak = new RegExp(`([-,.!;:)]\\s[^-,.!;:]{0,${maxLength - minLength}}|\\s\\S*)$`)
function listLabel(h: Html.H<Msg>, title: string) {
  if (title.length < maxLength) return title
  const match = titleBreak.exec(title.slice(0, maxLength))
  const index = match && match.index > minLength ? match.index + 1 : maxLength
  return h.span(title.slice(0, index), h.s(title.slice(index)))
}

function sourceLink(h: Html.H<Msg>, post: Post) {
  return h.a.attrs({
    'data-article': post.id, 'data-read': post.isRead ? 'true' : undefined,
    rel: 'noopener noreferrer'
  })
}

export function articleLink(h: Html.H<Msg>, post: Post, shorten: boolean) {
  const label = articleLabel(post)
  return sourceLink(h, post).class('article-link', post.isRead && 'is-read')
    .attrs({ href: safeUrl(post.url) || Route.View.href({ params: { id: post.id } }) })
    .children(shorten ? listLabel(h, label) : label)
}

export function openOriginal(h: Html.H<Msg>, post: Post) {
  const href = safeUrl(post.url)
  return href && sourceLink(h, post).attrs({ href, target: '_blank' }).children('Open original ↗')
}
