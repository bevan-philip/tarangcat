import * as Head from 'effect/ui/Head'
import * as HtmlHead from 'effect/ui/html/HtmlHead'
import { articleExcerpt } from '../data/excerpt'
import type { FullPost } from '../data/types'
import { articleLabel, safeUrl } from './sanitization'

function describe(post: FullPost, site: string | undefined) {
  const url = safeUrl(post.url)
  const description = articleExcerpt(post.summary, post.content)
  const published = post.publishedAt
  // No og:image: Web Clipper takes it for a cover, and removes that image from the
  // clipped body wherever it was.
  const property = (name: string, content: string | null | undefined | false) =>
    content ? [HtmlHead.meta({ property: name, content })] : []
  return [
    Head.title(articleLabel(post)),
    ...(description ? [HtmlHead.meta({ name: 'description', content: description })] : []),
    ...property('og:title', articleLabel(post)),
    ...property('og:site_name', site),
    ...property('og:url', url),
    ...property('article:published_time', Number.isFinite(Number(published)) && published.toISOString())
  ]
}

const described = new WeakMap<FullPost, ReturnType<typeof describe>>()

/**
 * Head entries describing an open article to tools that read the page, such as
 * Obsidian Web Clipper. The head is folded on every render and parsing a body is
 * not cheap, so each loaded article is described once.
 */
export function articleHead(post: FullPost, site: string | undefined) {
  const known = described.get(post)
  if (known) return known
  const entries = describe(post, site)
  described.set(post, entries)
  return entries
}
