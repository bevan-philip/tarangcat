import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Router from 'effect/ui/Router'
import * as BrowserRouter from 'effect/ui/html/BrowserRouter'
import * as BrowserHost from 'effect/ui/html/BrowserHost'
import { App } from './app/App'
import { loadSettings } from './app/browser'
import { commands } from './app/commands'
import { Route } from './app/routes'
import { TarangLive } from './data/tarang'
import './styles/app.scss'

const props = Router.currentRoute(Route).pipe(Effect.map(route => ({ route, settings: loadSettings() })))
const root = BrowserHost.mount(App, props, document.getElementById('fraidy')!, { head: false })
Effect.runFork(root.pipe(
  Layer.provide(BrowserRouter.layer({ routes: Route })),
  Layer.provide(commands),
  Layer.provide(TarangLive),
  Layer.launch
))
