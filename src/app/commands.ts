import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import * as Command from 'effect/ui/Command'
import * as AsyncResult from 'effect/reactivity/AsyncResult'
import { Tarang } from '../data/tarang'
import { ArticleId, FeedId } from '../data/types'
import { visibleCategories } from './categories'
import { ArticleWrite, BulkWrite, FeedWrite, Msg } from './model'
import { patchPosts, Starred, Summary } from './queries'
import { feedRoute, Route } from './routes'

// The summary as last read, even if stale, or a fresh read when there is none.
// A Command body may need only framework services, so the layer captures the query.
const lastSummary = Effect.gen(function*() {
  const summary = yield* Summary
  return Summary.peek({}).pipe(
    Effect.flatMap(result => Option.match(AsyncResult.value(result), { onSome: Effect.succeed, onNone: () => Summary.get({}) })),
    Effect.provideService(Summary, summary)
  )
})

/** Rereads both lists now, as on focus or Try again. */
export class ReloadLists extends Command.Service<ReloadLists>()('ReloadLists', {
  invalidates: () => [Summary, Starred]
}) {
  static readonly layer = this.toLayer(() => Effect.void)
}

// Only reads switch on navigation. All writes belong to the root component,
// so leaving the page that issued one does not interrupt it. Writes invalidate
// the lists they change, which refetch once nothing is pending on them.
export class LoadReader extends Command.Service<LoadReader>()('LoadReader', {
  args: { id: ArticleId }, mode: 'switch', success: Msg
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return ({ id }) => Effect.gen(function*() {
      const { post, feedId } = yield* api.fetchArticle(id)
      const cached = Option.getOrUndefined(AsyncResult.value(yield* Summary.peek({})))?.all[feedId]
      // A missing feed label must not make the article unreadable.
      const feed = cached ?? (yield* api.fetchFollow(feedId).pipe(Effect.orElseSucceed(() => null)))
      return Msg.ReaderLoaded({ post, title: feed?.title ?? '', back: feed ? feedRoute(feed) : Route.Home() })
    }).pipe(Effect.catch(error => Effect.succeed(Msg.ReaderFailed({ error: error.status === 404
      ? 'This article is no longer available in Tarang.'
      : 'The article could not be loaded. Check the connection to Tarang and try again.' }))))
  }))
}

// The lists show the change at once and drop it again if the write fails.
export class WriteArticle extends Command.Service<WriteArticle>()('WriteArticle', {
  args: { id: ArticleId, write: ArticleWrite }, mode: 'queue', group: ['id'], success: Msg,
  optimistic: ({ id, write }) => patchPosts(id, post =>
    write._tag === 'MarkRead' ? { ...post, isRead: true } : { ...post, isStarred: write.starred })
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
  args: { id: FeedId }, mode: 'switch', success: Msg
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
    const summary = yield* lastSummary
    return ({ usedOnly }) => Effect.gen(function*() {
      const names = usedOnly ? visibleCategories((yield* summary).all)
        : (yield* api.listCategories()).map(category => category.name)
      return Msg.CategoriesLoaded({ names })
    }).pipe(Effect.catch(() => Effect.succeed(Msg.CategoriesFailed())))
  }))
}

export class SaveFeed extends Command.Service<SaveFeed>()('SaveFeed', {
  args: { write: FeedWrite }, success: Msg, invalidates: () => [Summary, Starred]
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

export class ApplyBulk extends Command.Service<ApplyBulk>()('ApplyBulk', {
  args: { write: BulkWrite, ids: S.Array(FeedId) }, success: Msg, invalidates: () => [Summary, Starred]
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return ({ write, ids }) => Effect.gen(function*() {
      const remove = write._tag === 'Delete'
      if (remove && !window.confirm(`Delete ${ids.length} selected feed${ids.length === 1 ? '' : 's'} and their cached articles? This cannot be undone.`)) {
        return Msg.BulkCancelled()
      }
      const apply = write._tag === 'Delete' ? api.removeFollow : yield* api.prepareFollowUpdate(
        write._tag === 'Move' ? { category: write.category } : { importance: write.importance })
      // One request at a time, with independent failures. Only failed rows remain selected.
      const succeeded: FeedId[] = [], failed: FeedId[] = []
      for (const id of ids) {
        const ok = yield* Effect.isSuccess(apply(id))
        if (ok) succeeded.push(id)
        else failed.push(id)
      }
      const message = `${succeeded.length} of ${ids.length} feeds updated.` +
        (failed.length ? ' Failed feeds remain selected. Try again.' : '')
      return Msg.BulkFinished({ failed, message })
    }).pipe(Effect.catch(() => Effect.succeed(Msg.BulkFinished({
      failed: ids,
      message: 'Could not prepare this update. Your selection is unchanged. Try again.'
    }))))
  }))
}

export const commands = Layer.mergeAll(
  ReloadLists.layer, LoadReader.layer, WriteArticle.layer, LoadEdit.layer,
  LoadCategories.layer, SaveFeed.layer, ApplyBulk.layer
)
