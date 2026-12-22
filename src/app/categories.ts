import * as Option from 'effect/Option'
import * as AsyncResult from 'effect/reactivity/AsyncResult'
import { HOME_CATEGORY as HOME } from '../data/tarang'
import { Importance, type Follow } from '../data/types'

export function visibleCategories(follows: Readonly<Record<string, Follow>>) {
  const used = new Set(Object.values(follows).map(follow => follow.category || HOME))
  used.delete(HOME)
  return [HOME, ...[...used].sort()]
}

/** The categories a form offers. A failed reread keeps the names it last had. */
export type Categories =
  | { readonly _tag: 'Loading' } | { readonly _tag: 'Failed' } | { readonly _tag: 'Loaded', readonly names: readonly string[] }

export function categoriesFrom<E>(result: AsyncResult.AsyncResult<readonly string[], E>): Categories {
  return Option.match(AsyncResult.value(result), {
    onSome: (names): Categories => ({ _tag: 'Loaded', names }),
    onNone: (): Categories => result._tag === 'Failure' && !result.waiting ? { _tag: 'Failed' } : { _tag: 'Loading' }
  })
}

export const categoryLoadError = 'Categories could not be loaded. You can still type a category.'

// Labels and refresh tiers adapted from Fraidycat v1.1 (vendor/fraidycat/LICENSE.md).
export const Importances = [
  [0, 'Real-time', '🚄', 'Following this with complete devotion.'],
  [1, 'Frequent', '🌄', 'Keep just out of view. Nevertheless: beloved.'],
  [7, 'Occasional', '🐇', 'For when I have free time.'],
  [30, 'Sometime', '🍊', 'Maintaining a mild curiosity here.'],
  [365, 'Rarely', '☂', "Not very active. Or, just don't lose this."]
] as const satisfies readonly (readonly [Importance, string, string, string])[]

/** Reads an importance from a select's value. */
export function importanceOf(value: string): Importance | undefined {
  return Importance.literals.find(importance => String(importance) === value)
}
