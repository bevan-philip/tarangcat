import * as S from 'effect/Schema'
import * as R from 'effect/ui/Route'
import { HOME_CATEGORY } from '../data/tarang'
import { Importance } from '../data/types'

const id = S.String.check(S.isPattern(/^\d+$/))
// Any other importance is dropped from the URL.
const importance = S.optionalKey(Importance)
const tag = S.optionalKey(S.String)

export const Route = R.union({
  Home: R.make('/', { search: { tag, importance } }),
  Tag: R.make('/tag/:tag', { params: { tag: S.String }, search: { importance } }),
  View: R.make('/view/:id', { params: { id } }),
  Edit: R.make('/edit/:id', { params: { id } }),
  Add: R.make('/add', { search: { tag, importance, url: S.optionalKey(S.String), title: S.optionalKey(S.String) } }),
  Starred: R.make('/starred'),
  Settings: R.make('/settings')
})
export type Route = typeof Route.Type

export function isList(route: Route) {
  return route._tag === 'Home' || route._tag === 'Tag'
}

export function categoryOf(route: Route) {
  if (route._tag === 'Tag') return route.params.tag
  return (route._tag === 'Home' && route.search.tag) || HOME_CATEGORY
}

export function categoryRoute(tag: string, importance?: Importance) {
  const search = importance === undefined ? {} : { importance }
  // Browsers normalize dot segments even if percent-encoded. Keep these names in search.
  return tag === '.' || tag === '..'
    ? Route.Home({ search: { tag, ...search } })
    : Route.Tag({ params: { tag }, search })
}

export function feedRoute({ category, importance }: { category?: string, importance: Importance }) {
  return categoryRoute(category?.trim() || HOME_CATEGORY, importance)
}
