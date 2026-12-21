import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import * as Stream from 'effect/Stream'
import * as Command from 'effect/ui/Command'
import * as Component from 'effect/ui/Component'
import * as Subscription from 'effect/ui/Subscription'
import * as HtmlSubscription from 'effect/ui/html/HtmlSubscription'
import { type Model, Msg, Settings } from './model'
import { parseRoute } from './routes'

const key = 'tarangcat.settings'
export function loadSettings(): Model['settings'] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) || '{}')
    if (Schema.is(Settings)(value)) return value
  } catch { /* Storage may be disabled, or contain corrupt data. */ }
  return {}
}

export const SaveSettings = Command.make('SaveSettings', { args: { settings: Settings } },
  ({ settings }) => Effect.sync(() => {
    try { localStorage.setItem(key, JSON.stringify(settings)) } catch { /* Session only. */ }
    return Component.noop
  }))

export const Navigate = Command.make('Navigate', { args: { path: Schema.String } },
  ({ path }) => Effect.sync(() => {
    window.location.hash = `!${path}`
    return Component.noop
  }))

export const Alert = Command.make('Alert', { args: { message: Schema.String } },
  ({ message }) => Effect.sync(() => {
    window.alert(message)
    return Component.noop
  }))

export function subscriptions({ model }: { model: Model }) {
  const listing = model.route.page === 'list' || model.route.page === 'starred'
  return [
    Subscription.make('hash', Stream.fromEventListener(window, 'hashchange').pipe(
      Stream.map(() => Msg.RouteChanged({ route: parseRoute(window.location.hash) }))
    )),
    listing && HtmlSubscription.onWindow('focus', Msg.Refresh()),
    // onVisibility also emits on mount, which would abort and duplicate the initial GET.
    listing && Subscription.make('visibility', Stream.fromEventListener(document, 'visibilitychange').pipe(
      Stream.filter(() => document.visibilityState === 'visible'), Stream.as(Msg.Refresh())
    )),
    // The route already issues the initial request. Stream.tick emits immediately.
    listing && Subscription.make('refresh', Stream.tick('1 minute').pipe(Stream.drop(1), Stream.as(Msg.Refresh()))),
    model.emojiOpen && HtmlSubscription.onDocument('click', ({ defaultPrevented }) =>
      defaultPrevented ? undefined : Msg.ToggleEmoji())
  ]
}
