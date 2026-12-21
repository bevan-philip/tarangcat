// Temporary Promise boundary for the Hyperapp store during the migration.
import * as Effect from 'effect/Effect'
import { makeTarang, type ApiError } from './tarang'
export { HOME_CATEGORY, ApiError } from './tarang'

const api = makeTarang(fetch)
function legacy<Args extends unknown[], A>(operation: (...args: Args) => Effect.Effect<A, ApiError>) {
  return (...args: Args) => Effect.runPromise(operation(...args))
}

export const fetchSummary = legacy(api.fetchSummary)
export const fetchArticle = legacy(api.fetchArticle)
export const updateArticleState = legacy(api.updateArticleState)
export const fetchStarred = legacy(api.fetchStarred)
export const fetchFollow = legacy(api.fetchFollow)
export const listCategories = legacy(api.listCategories)
export const addFollow = legacy(api.addFollow)
export const editFollow = legacy(api.editFollow)
export const removeFollow = legacy(api.removeFollow)
export const prepareFollowUpdate = legacy((change: Parameters<typeof api.prepareFollowUpdate>[0]) =>
  Effect.map(api.prepareFollowUpdate(change), update => legacy(update)))
