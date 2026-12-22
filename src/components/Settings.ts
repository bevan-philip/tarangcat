import type * as Html from 'effect/ui/html/Html'
import type { Model, Msg } from '../app/model'
import { images } from '../assets'

export function settings(h: Html.H<Msg>, _m: Model) {
  return h.div.id('settings').key('settings').children(
    h.div.class('about').children(
      h.img.attrs({ src: images['flatcat-512'], alt: 'tarangcat', title: 'tarangcat' }),
      h.h2('tarangcat'),
      h.p('Follow the ', h.em('whole'), ' Web.'),
      h.p.class('note').children(
        'The interface is ', h.a('Fraidycat').attr('href', 'https://github.com/kickscondor/fraidycat'),
        ' by Kicks Condor, vendored under the Blue Oak Model License. Feeds are fetched by Tarang, a headless RSS reader.'
      )
    )
  )
}
