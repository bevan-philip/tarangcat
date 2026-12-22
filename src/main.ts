import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Query from 'effect/ui/Query'
import * as Router from 'effect/ui/Router'
import * as BrowserRouter from 'effect/ui/html/BrowserRouter'
import * as BrowserHost from 'effect/ui/html/BrowserHost'
import { App } from './app/App'
import { loadSettings } from './app/browser'
import { commands } from './app/commands'
import { Article, Categories, persistence, Starred, Summary } from './app/queries'
import { Route } from './app/routes'
import { TarangLive } from './data/tarang'
import './styles/app.scss'

const props = Router.currentRoute(Route).pipe(Effect.map(route => ({ route, settings: loadSettings() })))
const root = BrowserHost.mount(App, props, document.getElementById('fraidy')!, { head: false })
// The host builds the app's query cache from the mount's context, so the
// saved lists are provided here.
Effect.runFork(root.pipe(
  Layer.provide(persistence),
  Layer.provide(BrowserRouter.layer({ routes: Route })),
  Layer.provide(commands),
  Layer.provide(Layer.mergeAll(Summary.layer, Starred.layer, Categories.layer, Article.layer, Query.layer())),
  Layer.provide(TarangLive),
  Layer.launch
))
