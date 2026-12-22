import * as S from 'effect/Schema'
import type * as Component from 'effect/ui/Component'
import * as Html from 'effect/ui/html/Html'
import * as AsyncResult from 'effect/reactivity/AsyncResult'
import { Model, Msg } from './model'
import { Article, Categories, Starred, Summary } from './queries'
import { Route } from './routes'
import { Settings } from './settings'

// Apart from App.ts, so update.ts can type itself against it.
export const AppDef = Html.component({
  name: 'Tarangcat', props: S.Struct({ route: Route, settings: Settings }), model: Model, message: Msg,
  // Lists are watched only while a page shows them. Feed forms offer the
  // categories in use, from the summary; bulk moves offer every category.
  queries: {
    summary: {
      query: Summary,
      args: ({ model: { page } }) => page._tag === 'List' || page._tag === 'Add' || page._tag === 'Edit' ? {} : undefined
    },
    starred: { query: Starred, args: ({ model }) => model.page._tag === 'Starred' ? {} : undefined },
    categories: { query: Categories, args: ({ model: { page } }) => page._tag === 'List' && page.bulk ? {} : undefined },
    article: {
      query: Article,
      args: ({ model: { page } }) => page._tag === 'View' ? { id: page.reader.id } : undefined,
      // By default the last article opened shows until the next one loads.
      dropPrevious: true,
      // Opening an unread article marks it as read.
      onChange: result => AsyncResult.isSuccess(result) && !result.value.post.isRead
        ? Msg.ArticleOpened({ id: result.value.post.id }) : undefined
    }
  },
  // Tarang owns the data and the model tracks requests a reload abandons, so
  // a history entry starts from init rather than a saved copy of the model.
  restore: false
})

export type H = Component.Helper<typeof AppDef>
