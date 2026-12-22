import DOMPurify from 'dompurify'

/** Bounded plain text from the first of these HTML fragments that has any. */
export function articleExcerpt(...sources: readonly (string | null)[]) {
  for (const html of sources) {
    const fragment = DOMPurify.sanitize(html || '', { RETURN_DOM_FRAGMENT: true, FORBID_TAGS: ['style'] })
    for (const element of fragment.querySelectorAll('p, div, br, li, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th')) {
      element.append(document.createTextNode(' '))
    }
    const text = fragment.textContent.replace(/\s+/g, ' ').trim()
    if (text) return text.length > 160 ? `${text.slice(0, 159).trimEnd()}…` : text
  }
  return ''
}
