import type * as Html from 'effect/ui/html/Html'
import { categoryOf } from '../app/routes'
import { type Categories, categoryLoadError, importanceOf, Importances } from '../app/categories'
import { type Bulk, Msg, type Model } from '../app/model'
import type { Follow, Importance } from '../data/types'


export function feedSelection(h: Html.H<Msg>, m: Model, bulk: Bulk, feed: Follow) {
  return h.input.class('feed-selection').attrs({ type: 'checkbox', 'aria-label': `Select ${feed.title || feed.url}` })
    .checked(!!bulk.selected[feed.id]).disabled(m.bulkBusy)
    .on('input', ({ checked }) => Msg.ChangeBulk({ selected: { ...bulk.selected, [feed.id]: checked } }))
}

function operationFields(h: Html.H<Msg>, m: Model, bulk: Bulk, categories: Categories) {
  return h.div.class('bulk-fields').children(
    h.div.children(
      h.label.attr('for', 'bulk-action').children('Action'),
      h.select.id('bulk-action').value(bulk.operation)
        .on('input', ({ value }) => {
          if (value === 'importance' || value === 'category' || value === 'delete') {
            return Msg.ChangeBulk({ operation: value })
          }
        })
        .children(
          h.option.attr('value', 'importance').children('Change importance'),
          h.option.attr('value', 'category').children('Move to category'),
          h.option.attr('value', 'delete').children('Delete feeds')
        )
    ),
    bulk.operation === 'importance' && h.div.children(
      h.label.attr('for', 'bulk-importance').children('Importance'),
      h.select.id('bulk-importance').value(String(bulk.importance))
        .on('input', ({ value }) => {
          const importance = importanceOf(value)
          if (importance !== undefined) return Msg.ChangeBulk({ importance })
        })
        .children(Importances.map(([value, label, icon]) =>
          h.option.attr('value', String(value)).children(`${icon} ${label}`)))
    ),
    bulk.operation === 'category' && h.div.children(
      h.label.attr('for', 'bulk-destination').children('Destination category'),
      h.input.id('bulk-destination').attrs({ type: 'text', list: 'bulk-categories', 'aria-describedby': 'bulk-category-help' })
        .value(bulk.destination).on('input', ({ value }) => Msg.ChangeBulk({ destination: value })),
      h.datalist.id('bulk-categories').children(categories._tag === 'Loaded' &&
        categories.names.map(name => h.option.attr('value', name)))
    )
  )
}

function bulkPanel(h: Html.H<Msg>, m: Model, bulk: Bulk, feeds: readonly Follow[], categories: Categories) {
  const selected = feeds.filter(feed => bulk.selected[feed.id]).length
  return h.div.id('bulk-panel').children(
    h.fieldset.disabled(m.bulkBusy).children(
      h.legend.children(`${selected} of ${feeds.length} selected`),
      h.div.class('bulk-selection').children(
        h.button.attr('type', 'button').on('click', () => Msg.ChangeBulk({
          selected: Object.fromEntries(feeds.map(feed => [feed.id, true]))
        })).children('Select all'),
        h.button.attr('type', 'button').on('click', Msg.ChangeBulk({ selected: {} })).children('Clear selection')
      ),
      operationFields(h, m, bulk, categories),
      bulk.operation === 'category' && categories._tag === 'Failed' && h.p.attr('role', 'status').children(
        categoryLoadError, ' ', h.button.attr('type', 'button').on('click', Msg.RetryCategories()).children('Retry categories')
      ),
      h.button.attr('type', 'button').disabled(!selected).on('click', Msg.ApplyBulk()).children(
        bulk.operation === 'delete' ? 'Delete selected feeds' : 'Apply to selected feeds'
      )
    ),
    bulk.operation === 'category' && h.p.id('bulk-category-help').children(
      h.small.children('Choose or type a category. Leave blank to move to Home.')
    ),
    h.p.attrs({ role: 'status', 'aria-live': 'polite' }).children(
      m.bulkBusy ? `Updating ${selected} feeds…` : bulk.message
    )
  )
}

// Bulk moves offer every category, including unused ones.
export function bulkFeeds(
  h: Html.H<Msg>, m: Model, bulk: Bulk | null, frequency: Importance, feeds: readonly Follow[], categories: Categories
) {
  const category = categoryOf(m.route)
  return h.section.class('bulk-feeds').key(`bulk-${category}-${frequency}`).children(
    h.button.attrs({ type: 'button', 'aria-expanded': `${!!bulk}`, 'aria-controls': 'bulk-panel' })
      .disabled(!bulk && (m.bulkBusy || !feeds.length))
      .on('click', bulk ? Msg.CloseBulk() : Msg.OpenBulk({ category, frequency }))
      .children('Manage feeds'),
    bulk && bulkPanel(h, m, bulk, feeds, categories)
  )
}
