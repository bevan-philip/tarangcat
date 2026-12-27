import DOMPurify from 'dompurify'

const maxLength = 160

function textOf(html: string) {
  // Tarang's own summaries are plain text, which needs no parsing.
  if (!/[<&\0]/.test(html)) return html.replace(/\s+/g, ' ').trim()
  const fragment = DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true, FORBID_TAGS: ['style'] })
  for (const element of fragment.querySelectorAll('p, div, br, li, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th')) {
    element.append(document.createTextNode(' '))
  }
  return fragment.textContent.replace(/\s+/g, ' ').trim()
}

// An article can be a megabyte long, and its start normally has text enough. The
// margin keeps whatever the cut broke, such as half an entity, out of the excerpt.
const startLength = 4096, margin = 40
function startOf(html: string) {
  if (html.length > startLength) {
    const text = textOf(html.slice(0, startLength))
    if (text.length > maxLength + margin) return text
  }
  return textOf(html)
}

/** Bounded plain text from the first of these HTML fragments that has any. */
export function articleExcerpt(...sources: readonly (string | null)[]) {
  for (const html of sources) {
    const text = startOf(html || '')
    if (text) return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text
  }
  return ''
}
