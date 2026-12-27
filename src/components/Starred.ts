import * as Option from 'effect/Option'
import * as AsyncResult from 'effect/reactivity/AsyncResult'
import type * as Html from 'effect/ui/html/Html'
import type { Model, Msg } from '../app/model'
import type { StarredResult } from '../app/queries'
import { articleError, articleEvents, articleLink, starButton } from '../reader/Controls'
import { refreshAlert } from './RefreshAlert'

export function starred(h: Html.H<Msg>, m: Model, result: StarredResult) {
  const posts = Option.getOrNull(AsyncResult.value(result))
  return h.div.id('starred').key('starred').onMount(articleEvents()).children(
    h.h2('Starred articles'),
    refreshAlert(h, result),
    posts === null
      ? result._tag === 'Initial' && h.p.attr('role', 'status').children('Loading starred articles…')
      : posts.length === 0
      ? h.p('Star an article to keep it here.')
      : h.ol.class('starred-list').children(posts.map(post => h.li.key(post.id).children(
        starButton(h, post),
        h.div(
          articleLink(h, post, false),
          h.p.class('starred-source').children(post.feedTitle, ' · ', post.publishedAt.toLocaleDateString()),
          articleError(h, m.articleErrors, post.id)
        )
      )))
  )
}
