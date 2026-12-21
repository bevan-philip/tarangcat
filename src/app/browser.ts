import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as Stream from 'effect/Stream'
import * as Command from 'effect/ui/Command'
import * as Component from 'effect/ui/Component'
import * as Router from 'effect/ui/Router'
import * as Subscription from 'effect/ui/Subscription'
import * as HtmlSubscription from 'effect/ui/html/HtmlSubscription'
import { editorOf, type Model, Msg } from './model'
import { Route } from './routes'
import { Settings } from './settings'

const key = 'tarangcat.settings'
export function loadSettings(): Settings {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) || '{}')
    return Option.getOrElse(Schema.decodeUnknownOption(Settings)(value), () => ({}))
  } catch { /* Storage may be disabled, or contain corrupt data. */ }
  return {}
}

export const SaveSettings = Command.make('SaveSettings', { args: { settings: Settings } },
  ({ settings }) => Effect.sync(() => {
    try { localStorage.setItem(key, JSON.stringify(settings)) } catch { /* Session only. */ }
    return Component.noop
  }))

export const Alert = Command.make('Alert', { args: { message: Schema.String } },
  ({ message }) => Effect.sync(() => {
    window.alert(message)
    return Component.noop
  }))

export function subscriptions({ model }: { model: Model }) {
  const listing = model.page._tag === 'List' || model.page._tag === 'Starred'
  return [
    Router.subscription(Route, model.route, route => Msg.RouteChanged({ route })),
    listing && HtmlSubscription.onWindow('focus', Msg.Refresh()),
    // onVisibility also emits on mount, which would abort and duplicate the initial GET.
    listing && Subscription.make('visibility', Stream.fromEventListener(document, 'visibilitychange').pipe(
      Stream.filter(() => document.visibilityState === 'visible'), Stream.as(Msg.Refresh())
    )),
    // The route already issues the initial request. Stream.tick emits immediately.
    listing && Subscription.make('refresh', Stream.tick('1 minute').pipe(Stream.drop(1), Stream.as(Msg.Refresh()))),
    editorOf(model.page)?.emojiOpen && HtmlSubscription.onDocument('click', ({ defaultPrevented }) =>
      defaultPrevented ? undefined : Msg.ToggleEmoji())
  ]
}
