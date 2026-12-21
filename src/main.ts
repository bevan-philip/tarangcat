import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as BrowserHost from 'effect/ui/html/BrowserHost'
import { App } from './app/App'
import { loadSettings } from './app/browser'
import { commands } from './app/commands'
import { parseRoute } from './app/routes'
import { TarangLive } from './data/tarang'
import './styles/app.scss'

const props = { route: parseRoute(window.location.hash), settings: loadSettings() }
const root = BrowserHost.mount(App, props, document.getElementById('fraidy')!, { head: false })
Effect.runFork(root.pipe(Layer.provide(commands), Layer.provide(TarangLive), Layer.launch))
