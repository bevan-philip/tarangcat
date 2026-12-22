import * as Option from 'effect/Option'
import * as AsyncResult from 'effect/reactivity/AsyncResult'
import type * as Html from 'effect/ui/html/Html'
import { Msg } from '../app/model'
import { sessionStart } from '../app/queries'
import { type ApiError, readFailure } from '../data/tarang'

// When the list on screen was saved by an earlier visit, or null for one read now.
function savedAt(result: AsyncResult.AsyncResult<unknown, unknown>) {
  const shown = result._tag === 'Failure' ? Option.getOrUndefined(result.previousSuccess) : result
  if (shown?._tag !== 'Success' || shown.timestamp >= sessionStart) return null
  const sameDay = new Date(shown.timestamp).toDateString() === new Date(sessionStart).toDateString()
  return new Date(shown.timestamp).toLocaleString(undefined, sameDay ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' })
}

// A failed read keeps showing the last list, if any, until a retry succeeds. A
// list saved by an earlier visit says when it was read, until Tarang replaces it.
export function refreshAlert(h: Html.H<Msg>, result: AsyncResult.AsyncResult<unknown, ApiError>) {
  const retrying = result.waiting
  const saved = savedAt(result)
  if (result._tag !== 'Failure') {
    return saved !== null && retrying && h.p.attr('role', 'status').children(`Showing the list from ${saved}. Refreshing…`)
  }
  return h.p.attr('role', 'alert').children(
    readFailure('Articles could not be refreshed.', Option.getOrUndefined(AsyncResult.error(result))), ' ',
    saved === null ? '' : `Showing the list from ${saved}. `,
    h.button.attr('type', 'button').disabled(retrying).on('click', Msg.Refresh())
      .children(retrying ? 'Trying again…' : 'Try again')
  )
}
