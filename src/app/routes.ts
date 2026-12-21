import * as S from 'effect/Schema'
import { HOME_CATEGORY } from '../data/tarang'

// Keep Fraidycat's #! bookmarks and bookmarklet. Effect UI's hash router uses #/.
export const Route = S.Struct({
  page: S.Literals(['list', 'view', 'edit', 'add', 'settings', 'starred']),
  id: S.String, tag: S.String, importance: S.NullOr(S.Number), url: S.String, title: S.String
})
export type Route = typeof Route.Type

export function parseRoute(hash: string): Route {
  const [path, ...query] = hash.replace(/^#!?\//, '').split('?')
  const [name, param] = (path || '').split('/')
  const params = new URLSearchParams(query.join('?'))
  const importance = Number(params.get('importance'))
  const id = param && /^\d+$/.test(param) ? param : ''
  const page = name === 'starred' || name === 'settings' || name === 'add' ? name
    : id && (name === 'edit' || name === 'view') ? name : 'list'
  let tag = params.get('tag') || HOME_CATEGORY
  if (name === 'tag' && param) {
    try { tag = decodeURIComponent(param) } catch { /* malformed bookmark: use Home */ }
  }
  return {
    page, id: page === 'edit' || page === 'view' ? id : '', tag,
    importance: params.has('importance') && Number.isFinite(importance) ? importance : null,
    url: params.get('url') || '', title: params.get('title') || ''
  }
}

export function tagPath({ category, importance }: { category?: string, importance: number }) {
  return `/tag/${encodeURIComponent(category?.trim() || HOME_CATEGORY)}?importance=${importance}`
}
