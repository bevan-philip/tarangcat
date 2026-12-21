import * as S from 'effect/Schema'
import * as Html from 'effect/ui/html/Html'
import { images, svg, webp } from '../assets'
import { feedForm } from '../components/FeedForm'
import { addLink, feedList } from '../components/FeedList'
import { settings } from '../components/Settings'
import { starred } from '../reader/Controls'
import { reader } from '../reader/Reader'
import { subscriptions } from './browser'
import { Model, Msg, type Page } from './model'
import { Route } from './routes'
import { Settings } from './settings'
import { initialModel, loadPage, update } from './update'

function body(h: Html.H<Msg>, m: Model, page: Exclude<Page, { _tag: 'View' }>) {
  switch (page._tag) {
    case 'Starred': return starred(h, m)
    case 'Settings': return settings(h, m)
    case 'Add':
    case 'Edit': return feedForm(h, m, page)
    case 'List': return feedList(h, m, page)
  }
}

function view(h: Html.H<Msg>, m: Model) {
  const theme = `theme--${m.settings['mode-theme'] ?? 'auto'}`
  const { page } = m
  if (page._tag === 'View') return h.div.class(theme, 'reader-mode').children(reader(h, m, page.reader))
  if (page._tag === 'List' && !m.summaryLoaded && m.refreshState !== 'failed') {
    return h.div.id('scanner').children(
      h.div.id('logo').children(h.img.attr('src', images.fc)),
      h.div.id('loading').children(h.img.attrs({ src: webp.catspace, alt: '...' }), h.p('LOADING'))
    )
  }
  return h.div.class(theme).children(h.article(
    h.header(
      h.div.id('menu').children(h.ul(
        h.li(h.a.class('pink').attrs({ href: addLink(m), title: 'Add a Follow', accesskey: 'n' })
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
}

export const App = Html.component({
  name: 'Tarangcat', props: S.Struct({ route: Route, settings: Settings }), model: Model, message: Msg,
  // Tarang owns the data and the model tracks requests a reload abandons, so
  // a history entry starts from init rather than a saved copy of the model.
  restore: false
}).make({
  init: $ => {
    const model = initialModel($.props.route, $.props.settings)
    return $.set(model).run(...loadPage(model))
  },
  update, subscriptions, view
})
