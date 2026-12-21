import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as S from 'effect/Schema'
import * as Command from 'effect/ui/Command'
import { type FollowChange, HOME_CATEGORY, Tarang } from '../data/tarang'
import { Follow } from '../data/types'
import { visibleCategories } from './categories'
import { ArticleWrite, Bulk, FeedWrite, Msg } from './model'
import { feedRoute, Route } from './routes'

// Only reads switch on navigation. All writes belong to the root component,
// so leaving the page that issued one does not interrupt it.
export class Refresh extends Command.Service<Refresh>()('Refresh', {
  args: { starred: S.Boolean }, mode: 'switch', success: Msg
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return ({ starred }) => Effect.gen(function*() {
      if (starred) return Msg.StarredLoaded({ posts: yield* api.fetchStarred() })
      const all = yield* api.fetchSummary()
      return Msg.SummaryLoaded({ all, now: yield* Clock.currentTimeMillis })
    }).pipe(Effect.catch(() => Effect.succeed(Msg.RefreshFailed())))
  }))
}

export class LoadReader extends Command.Service<LoadReader>()('LoadReader', {
  args: { id: S.String, all: S.Record(S.String, Follow) }, mode: 'switch', success: Msg
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return ({ id, all }) => Effect.gen(function*() {
      const { post, feedId } = yield* api.fetchArticle(id)
      // A missing feed label must not make the article unreadable.
      const feed = all[feedId] ?? (yield* api.fetchFollow(feedId).pipe(Effect.orElseSucceed(() => null)))
      return Msg.ReaderLoaded({ post, title: feed?.title ?? '', back: feed ? feedRoute(feed) : Route.Home() })
    }).pipe(Effect.catch(error => Effect.succeed(Msg.ReaderFailed({ error: error.status === 404
      ? 'This article is no longer available in Tarang.'
      : 'The article could not be loaded. Check the connection to Tarang and try again.' }))))
  }))
}

export class WriteArticle extends Command.Service<WriteArticle>()('WriteArticle', {
  args: { id: S.String, write: ArticleWrite }, mode: 'queue', group: ['id'], success: Msg
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return ({ id, write }) => api.updateArticleState(id,
      write._tag === 'MarkRead' ? { is_read: true } : { is_starred: write.starred }
    ).pipe(Effect.match({
      onSuccess: result => Msg.ArticleSaved({ id, result }),
      onFailure: () => Msg.ArticleFailed({ id, write })
    }))
  }))
}

export class LoadEdit extends Command.Service<LoadEdit>()('LoadEdit', {
  args: { id: S.String }, mode: 'switch', success: Msg
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return ({ id }) => api.fetchFollow(id).pipe(Effect.match({
      onSuccess: ({ url, title, category, importance, feed }) =>
        Msg.EditLoaded({ draft: { url, title, category: category ?? '', importance, feed } }),
      onFailure: error => Msg.EditFailed({ error: error.status === 404
        ? 'This feed is no longer available in Tarang.' : 'The feed could not be loaded. Try again.' })
    }))
  }))
}

export class LoadCategories extends Command.Service<LoadCategories>()('LoadCategories', {
  args: { usedOnly: S.Boolean }, mode: 'switch', success: Msg
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return ({ usedOnly }) => Effect.gen(function*() {
      const names = usedOnly ? visibleCategories(yield* api.fetchSummary())
        : (yield* api.listCategories()).map(category => category.name)
      return Msg.CategoriesLoaded({ names })
    }).pipe(Effect.catch(() => Effect.succeed(Msg.CategoriesFailed())))
  }))
}

export class SaveFeed extends Command.Service<SaveFeed>()('SaveFeed', {
  args: { write: FeedWrite }, success: Msg
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return ({ write }) => Effect.gen(function*() {
      switch (write._tag) {
        case 'Delete': {
          const { id, draft } = write
          if (!window.confirm(`Delete ${draft.title || draft.url}?\n(${draft.url})`)) return Msg.SaveCancelled()
          yield* api.removeFollow(id)
          return Msg.FeedSaved({ route: Route.Home() })
        }
        case 'Edit':
          yield* api.editFollow(write.id, write.draft)
          return Msg.FeedSaved({ route: feedRoute(write.draft) })
        case 'Add': {
          // Discovery may change both the website and the title. Use the saved feed.
          const created = yield* api.addFollow(write.draft)
          return Msg.FeedSaved({ route: feedRoute(yield* api.fetchFollow(created)) })
        }
      }
    }).pipe(Effect.catch(error => Effect.succeed(Msg.SaveFailed({ message: error.message }))))
  }))
}

export function bulkChange(bulk: typeof Bulk.Type): FollowChange {
  return bulk.operation === 'category'
    ? { category: bulk.destination.trim() || HOME_CATEGORY }
    : { importance: bulk.importance }
}

export class ApplyBulk extends Command.Service<ApplyBulk>()('ApplyBulk', {
  args: { bulk: Bulk, ids: S.Array(S.String) }, success: Msg
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return ({ bulk, ids }) => Effect.gen(function*() {
      const remove = bulk.operation === 'delete'
      if (remove && !window.confirm(`Delete ${ids.length} selected feed${ids.length === 1 ? '' : 's'} and their cached articles? This cannot be undone.`)) {
        return Msg.BulkCancelled()
      }
      const write = remove ? api.removeFollow : yield* api.prepareFollowUpdate(bulkChange(bulk))
      // One request at a time, with independent failures. Only failed rows remain selected.
      const succeeded: string[] = [], failed: string[] = []
      for (const id of ids) {
        const ok = yield* Effect.isSuccess(write(id))
        if (ok) succeeded.push(id)
        else failed.push(id)
      }
      const message = `${succeeded.length} of ${ids.length} feeds updated.` +
        (failed.length ? ' Failed feeds remain selected. Try again.' : '')
      return Msg.BulkFinished({ bulk, succeeded, failed, message })
    }).pipe(Effect.catch(() => Effect.succeed(Msg.BulkFinished({
      bulk, succeeded: [], failed: ids,
      message: 'Could not prepare this update. Your selection is unchanged. Try again.'
    }))))
  }))
}

export const commands = Layer.mergeAll(
  Refresh.layer, LoadReader.layer, WriteArticle.layer, LoadEdit.layer,
  LoadCategories.layer, SaveFeed.layer, ApplyBulk.layer
)
