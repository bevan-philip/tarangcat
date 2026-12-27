import * as Option from 'effect/Option'
import * as AsyncResult from 'effect/reactivity/AsyncResult'
import * as Head from 'effect/ui/Head'
import * as HtmlHead from 'effect/ui/html/HtmlHead'
import { images, svg, webp } from './assets'
import { feedForm } from './components/FeedForm'
import { addLink, feedList } from './components/FeedList'
import { settings } from './components/Settings'
import { starred } from './components/Starred'
import { articleHead } from './reader/metadata'
import { reader } from './reader/Reader'
import { subscriptions } from './app/browser'
import { categoriesFrom, visibleCategories } from './app/categories'
import { AppDef, type H } from './app/definition'
import type { Model, Page } from './app/model'
import { Route } from './app/routes'
import { initialModel, loadPage, update } from './app/update'

const empty = { all: {}, now: 0 }

function body(h: H, m: Model, page: Exclude<Page, { _tag: 'View' }>) {
  switch (page._tag) {
    case 'Starred': return starred(h, m, h.queries.starred)
    case 'Settings': return settings(h, m)
    case 'Add':
    case 'Edit': return feedForm(h, m, page, categoriesFrom(AsyncResult.map(h.queries.summary, ({ all }) => visibleCategories(all))))
    case 'List': {
      const result = h.queries.summary
      const summary = Option.getOrElse(AsyncResult.value(result), () => empty)
      return feedList(h, m, page, result, summary, categoriesFrom(h.queries.categories))
    }
  }
}

const view = AppDef.view((h, m) => {
  const theme = `theme--${m.settings['mode-theme'] ?? 'auto'}`
  const { page } = m
  if (page._tag === 'View') return h.div.class(theme, 'reader-mode').children(reader(h, m, page.reader, h.queries.article))
  const summary = h.queries.summary
  if (page._tag === 'List' && AsyncResult.isInitial(summary)) {
    return h.div.id('scanner').children(
      h.div.id('logo').children(h.img.attr('src', images.fc)),
      h.div.id('loading').children(h.img.attrs({ src: webp.catspace, alt: '...', width: '420', height: '459' }), h.p('LOADING'))
    )
  }
  return h.div.class(theme).children(h.article(
    h.header(
      h.div.id('menu').children(h.ul(
        h.li(h.a.class('pink').attrs({ href: addLink(m, Option.getOrElse(AsyncResult.value(summary), () => empty).all), title: 'Add a Follow', accesskey: 'n' })
          .children(h.img.attrs({ src: svg.add, width: '16' }))),
        h.li(h.a.attrs({ href: Route.Starred.href(), title: 'Starred articles', 'aria-label': 'Starred articles',
          'aria-current': m.route._tag === 'Starred' ? 'page' : undefined }).children('☆')),
        h.li(h.a.attrs({ href: Route.Settings.href(), title: 'Settings' }).children(h.img.attrs({ src: svg.gear, width: '16' })))
      )),
      h.h1(h.a.attr('href', Route.Home.href()).children(h.img.attrs({ src: images.fc, alt: 'Fraidycat', title: 'Fraidycat' })))
    ),
    h.section(body(h, m, page)),
    h.footer(h.p('\u00a0'))
  ))
})

const defaultHead = [
  Head.title('tarangcat'),
  HtmlHead.meta({ name: 'description', content: "Fraidycat's interface, fed from Tarang." })
]

export const App = AppDef.make({
  init: $ => {
    const model = initialModel($.props.route, $.props.settings)
    return $.set(model).run(...loadPage(model))
  },
  update, subscriptions, view,
  head: ({ model, queries }) => {
    const loaded = model.page._tag === 'View' ? Option.getOrNull(AsyncResult.value(queries.article)) : null
    return loaded ? articleHead(loaded.post, loaded.feed?.title) : defaultHead
  }
})
