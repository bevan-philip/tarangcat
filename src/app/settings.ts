import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'

const SortFollows = S.Literals(['createdAt', 'title'])
const UpdatedAt = S.Literal('updatedAt')
const ExpandAll = S.Literal('all')
export const Theme = S.Literals(['light', 'dark'])
export const ReaderFont = S.Literals(['serif', 'sans', 'mono'])
export const ReaderSize = S.Literals(['small', 'medium', 'large'])

// Display preferences, kept in local storage. An absent key is the default.
// A stored value that no longer decodes is dropped without losing the others.
const stored = <A extends S.Top>(schema: A) => S.optionalKey(schema.pipe(S.catchDecoding(() => Effect.succeedNone)))
export const Settings = S.Struct({
  'sort-follows': stored(SortFollows),
  'mode-updates': stored(UpdatedAt),
  'mode-expand': stored(ExpandAll),
  'mode-theme': stored(Theme),
  'reader-font': stored(ReaderFont),
  'reader-size': stored(ReaderSize)
})
export type Settings = typeof Settings.Type

// The settings to change. Null restores a default.
const change = <A extends S.Top>(schema: A) => S.optionalKey(S.NullOr(schema))
export const SettingsChange = S.Struct({
  'sort-follows': change(SortFollows),
  'mode-updates': change(UpdatedAt),
  'mode-expand': change(ExpandAll),
  'mode-theme': change(Theme),
  'reader-font': change(ReaderFont),
  'reader-size': change(ReaderSize)
})
export type SettingsChange = typeof SettingsChange.Type

/** Applies a change. With toggle, choosing the current value restores the default. */
export function applySettings(settings: Settings, change: SettingsChange, toggle: boolean): Settings {
  const next: Record<string, unknown> = { ...settings }
  for (const [name, value] of Object.entries(change)) {
    if (value === null || (toggle && next[name] === value)) delete next[name]
    else next[name] = value
  }
  return S.decodeUnknownSync(Settings)(next)
}
