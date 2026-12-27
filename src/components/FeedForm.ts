import type * as Html from 'effect/ui/html/Html'
import { type Categories, categoryLoadError, importanceOf, Importances } from '../app/categories'
import { type Editor, type FormPage, Msg, type Model } from '../app/model'
import { webp } from '../assets'
import { HOME_CATEGORY } from '../data/tarang'

// Form markup and copy adapted from Fraidycat v1.1 (vendor/fraidycat/LICENSE.md).
const discovery = 'Paste a feed URL, website homepage, supported YouTube URL, or Bluesky profile. Tarang discovers the feed automatically.'

const emoji = [
  '🏠', '📚', '🎨', '🎧', '🎬', '📷', '🕹️', '🧪',
  '💻', '📰', '🌍', '🔬', '🍳', '🌱', '🐈', '🐕',
  '⚽', '🚲', '✈️', '🧵', '🎲', '🪩', '🛠️', '💬',
  '❤️', '⭐', '🔥', '💡', '🧠', '📈', '🗺️', '🎵'
]

function categoryField(h: Html.H<Msg>, m: Model, { draft: { category }, emojiOpen }: Editor, categories: Categories) {
  const current = category.trim() || HOME_CATEGORY
  const button = h.button.attr('type', 'button').disabled(m.save !== 'idle')
  const names = categories._tag === 'Loaded' ? categories.names : []
  return h.div(
    h.label('Category').attr('for', 'category').class('optional'),
    h.input.id('category').attr('type', 'text').value(category)
      .on('input', ({ value }) => Msg.ChangeDraft({ category: value })),
    // The document subscription dismisses the picker on clicks not prevented here.
    h.a('😁').class('emoji').attrs({ href: '#', 'aria-label': 'Choose emoji', 'aria-expanded': `${emojiOpen}` })
      .on('click', Msg.ToggleEmoji(), { preventDefault: true }),
    emojiOpen && h.div.class('emoji-picker').key('emoji-picker').children(
      emoji.map(value => button.on('click', Msg.PickEmoji({ value }), { preventDefault: true }).children(value))
    ),
    names.length > 0 && h.div.class('category-choices').key('category-choices')
      .attrs({ role: 'group', 'aria-label': 'Existing categories' }).children(
        names.map(name => button.key(name)
          .class(/[\p{L}\p{N}]/u.test(name) ? 'text-category' : 'emoji-category')
          .attr('aria-pressed', `${current === name}`)
          .on('click', Msg.ChangeDraft({ category: name === HOME_CATEGORY ? '' : name }))
          .children(name))
      ),
    categories._tag === 'Failed' ? h.p.class('note').attr('role', 'status').children(
      categoryLoadError, ' ', button.on('click', Msg.RetryCategories()).children('Try again')
    ) : categories._tag === 'Loading' && h.p('Loading categories…').class('note').attr('role', 'status'),
    h.p('Choose an existing category or type a new one.').class('note'),
    h.p('(Optional. If left blank, this follow appears on the main page.)').class('note')
  )
}

function fields(h: Html.H<Msg>, m: Model, adding: boolean, editor: Editor, categories: Categories) {
  const { draft } = editor
  const urlId = adding ? 'url' : 'website-url'
  return h.form.class('follow').on('submit', Msg.SubmitFeed()).children(
    h.div(
      h.label(adding ? 'URL' : 'Website URL').attr('for', urlId),
      h.input.id(urlId).attrs({
        type: 'text', name: urlId, autocorrect: 'off', autocapitalize: 'none', autofocus: adding ? '' : undefined
      }).value(draft.url).on('input', ({ value }) => Msg.ChangeDraft({ url: value })),
      h.p(adding ? `(${discovery})` : '(Leave empty to use the subscription URL.)').class('note')
    ),
    h.div(
      h.label('Importance').attr('for', 'importance'),
      h.select.id('importance').attr('name', 'importance').value(String(draft.importance))
        .on('change', ({ value }) => {
          const importance = importanceOf(value)
          if (importance !== undefined) return Msg.ChangeDraft({ importance })
        })
        .children(Importances.map(([value, name, icon, hint]) =>
          h.option(`${icon} ${name} — ${hint}`).attr('value', String(value)))),
      h.p("Only 'Real-time' follows will highlight the tab when there are updates.").class('note')
    ),
    categoryField(h, m, editor, categories),
    h.div(
      h.label('Title').attr('for', 'title').class('optional'),
      h.input.id('title').attr('type', 'text').value(draft.title)
        .on('input', ({ value }) => Msg.ChangeDraft({ title: value })),
      h.p(adding ? '(Leave empty to use the title detected by Tarang.)' : '(Leave empty to keep the current title.)').class('note')
    ),
    h.button('Save').attr('type', 'submit').disabled(m.save !== 'idle'),
    !adding && h.button('Delete This').attr('type', 'button').class('delete').disabled(m.save !== 'idle')
      .on('click', Msg.DeleteFeed()),
    m.save === 'detached' && h.p('Finishing an earlier save…').class('note').attr('role', 'status'),
    // Lazy, with loading set before src: the image is large, and only a save shows it.
    h.div.id('working').style({ display: m.save === 'saving' && 'block' }).children(
      h.div(h.img.attrs({ loading: 'lazy', src: webp.working }), h.p('FOLLOWING'))
    )
  )
}

// Offers the categories in use.
export function feedForm(h: Html.H<Msg>, m: Model, page: FormPage, categories: Categories) {
  if (page._tag === 'Add') {
    return h.div.id('add-feed').key('add-feed').children(
      h.h2('Add a Follow'),
      h.p('What feed do you want to follow?'),
      h.p(h.em(discovery)).class('note'),
      fields(h, m, true, page.editor, categories)
    )
  }
  const { form } = page
  return h.div.id('edit-feed').key(`edit-feed-${page.id}`).children(
    h.h2('Edit a Follow'),
    form._tag === 'Ready' ? h.div(h.p('Subscription URL: ', h.code(form.editor.draft.feed)), fields(h, m, false, form.editor, categories))
      : form._tag === 'Failed' ? h.div(
        h.p(form.error).attr('role', 'alert'),
        h.button('Try again').on('click', Msg.RetryEdit())
      ) : h.p('Loading feed…').attr('role', 'status')
  )
}
