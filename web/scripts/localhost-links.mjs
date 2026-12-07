/**
 * VitePress 1.6 records an external href as a dead-link candidate only when
 * the scheme is stripped and the rest starts with `//localhost:` (it requires
 * a port). `ignoreDeadLinks: 'localhostLinks'` then skips any href that
 * starts with `//localhost` after the same strip, including the form the
 * checker produces by appending `index` to a trailing slash.
 *
 * Predicates are copied from vitepress@1.6.4
 * `dist/node/chunk-*.js` (`linkPlugin` / `shouldIgnoreDeadLink`).
 * `content.test.mjs` fails if a VitePress upgrade moves those strings.
 */

export const IGNORE_DEAD_LINKS = 'localhostLinks'

const EXTERNAL_URL_RE = /^(?:[a-z]+:|\/\/)/i

/** Href shape VitePress pushes onto `env.links` for an external URL. */
export function isLocalhostDeadLinkCandidate(url) {
  return url.replace(EXTERNAL_URL_RE, '').startsWith('//localhost:')
}

/**
 * URL after the dead-link pass strips query/hash and `.html`/`.md`, then
 * turns a trailing slash into `index`.
 */
export function urlCheckedForDeadLink(url) {
  let next = url.replace(/[?#].*$/, '').replace(/\.(html|md)$/, '')
  if (next.endsWith('/')) next += 'index'
  return next
}

/** True when `ignoreDeadLinks: 'localhostLinks'` skips this href. */
export function isIgnoredLocalhostLink(url) {
  return url.replace(EXTERNAL_URL_RE, '').startsWith('//localhost')
}
