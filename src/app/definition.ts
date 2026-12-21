import * as S from 'effect/Schema'
import type * as Component from 'effect/ui/Component'
import * as Html from 'effect/ui/html/Html'
import { Model, Msg } from './model'
import { Starred, Summary } from './queries'
import { Route } from './routes'
import { Settings } from './settings'

// Apart from App.ts, so update.ts can type itself against it.
export const AppDef = Html.component({
  name: 'Tarangcat', props: S.Struct({ route: Route, settings: Settings }), model: Model, message: Msg,
  // Lists are watched only while a page shows them.
  queries: {
    summary: { query: Summary, args: ({ model }) => model.page._tag === 'List' ? {} : undefined },
    starred: { query: Starred, args: ({ model }) => model.page._tag === 'Starred' ? {} : undefined }
  },
  // Tarang owns the data and the model tracks requests a reload abandons, so
  // a history entry starts from init rather than a saved copy of the model.
  restore: false
})

export type H = Component.Helper<typeof AppDef>
