import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as S from 'effect/Schema'
import * as Command from 'effect/ui/Command'
import { ApiError, readFailure, Tarang } from '../data/tarang'
import { ArticleId, FeedId, WireArticleState } from '../data/types'
import { ArticleWrite, BulkWrite, FeedWrite, Msg } from './model'
import { Article, Categories, patchPosts, Starred, Summary } from './queries'
import { feedRoute, Route } from './routes'

/** Rereads the lists now, as on focus or Try again. Only those shown refetch at once. */
export class ReloadLists extends Command.Service<ReloadLists>()('ReloadLists', {
  invalidates: () => [Summary, Starred, Categories]
}) {
  static readonly layer = this.toLayer(() => Effect.void)
}

/** Retries the categories a page offers: every category for bulk moves, or those in use. */
export class ReloadCategories extends Command.Service<ReloadCategories>()('ReloadCategories', {
  args: { every: S.Boolean }, invalidates: ({ every }) => [every ? Categories : Summary]
}) {
  static readonly layer = this.toLayer(() => Effect.void)
}

export class ReloadArticle extends Command.Service<ReloadArticle>()('ReloadArticle', {
  args: { id: ArticleId }, invalidates: ({ id }) => [Article.entry({ id })]
}) {
  static readonly layer = this.toLayer(() => Effect.void)
}

// Only reads switch on navigation. All writes belong to the root component,
// so leaving the page that issued one does not interrupt it. Writes invalidate
// the lists they change, which refetch once nothing is pending on them.

// The lists show the change at once and drop it again if the write fails. Only a
// typed failure drops it, so this one is mapped to a message where it is issued.
export class WriteArticle extends Command.Service<WriteArticle>()('WriteArticle', {
  args: { id: ArticleId, write: ArticleWrite }, mode: 'queue', group: ['id'], success: WireArticleState, error: ApiError,
  optimistic: ({ id, write }) => patchPosts(id, post =>
    write._tag === 'MarkRead' ? { ...post, isRead: true } : { ...post, isStarred: write.starred })
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const api = yield* Tarang
    return ({ id, write }) => api.updateArticleState(id,
      write._tag === 'MarkRead' ? { is_read: true } : { is_starred: write.starred })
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
        ? 'This feed is no longer available in Tarang.' : readFailure('The feed could not be loaded.', error) })
    }))
  }))
}

export class SaveFeed extends Command.Service<SaveFeed>()('SaveFeed', {
  args: { write: FeedWrite }, success: Msg, invalidates: () => [Summary, Starred, Categories]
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
          // The feed exists from here on: a failed read must not look like a failed
          // save, or saving again would add it twice.
          const created = yield* api.addFollow(write.draft)
          const saved = yield* api.fetchFollow(created).pipe(Effect.orElseSucceed(() => write.draft))
          return Msg.FeedSaved({ route: feedRoute(saved) })
        }
      }
    }).pipe(Effect.catch(error => Effect.succeed(Msg.SaveFailed({ message: error.message }))))
  }))
}

export class ApplyBulk extends Command.Service<ApplyBulk>()('ApplyBulk', {
  args: { write: BulkWrite, ids: S.Array(FeedId) }, success: Msg, invalidates: () => [Summary, Starred, Categories]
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
  ReloadLists.layer, ReloadCategories.layer, ReloadArticle.layer, WriteArticle.layer, LoadEdit.layer, SaveFeed.layer, ApplyBulk.layer
)
