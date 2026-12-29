import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const CATEGORY_BY_BOT_DIR = {
  github: 'github',
  huggingface: 'huggingface',
  skills: 'skill',
}

const WEEKLY_FILE_PATTERN = /weekly\.md$/i
const TRACKING_QUERY_PARAMS = new Set(['ref', 'source'])
const IGNORED_HOSTS = new Set(['githubtrending.today'])
const IGNORED_PATH_PREFIXES = ['/trending', '/explore', '/topics']
const EXPLICIT_URL_LABEL_RE =
  /(?:仓库|模型页|模型卡|模型|项目|主页|技能|Skill|代码库|GitHub|Hugging\s*Face)\s*[：:]\s*(?:\[[^\]]*\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s)]+))/gi
const MARKDOWN_LINK_RE = /\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/g
const RAW_URL_RE = /https?:\/\/[^\s)>"'`，。；：、）\]]+/g

function stripTrailingPunctuation(raw) {
  return raw.replace(/[.,;:!?。，；：！？、）\]]+$/u, '')
}

export function normalizeBookmarkUrl(raw) {
  const cleaned = stripTrailingPunctuation(String(raw ?? '').trim())
  if (!cleaned) return ''
  let parsed
  try {
    parsed = new URL(cleaned)
  } catch {
    return cleaned.replace(/\/+$/, '')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return ''
  }
  parsed.protocol = parsed.protocol.toLowerCase()
  parsed.hostname = parsed.hostname.toLowerCase()
  if (
    (parsed.protocol === 'https:' && parsed.port === '443') ||
    (parsed.protocol === 'http:' && parsed.port === '80')
  ) {
    parsed.port = ''
  }
  parsed.hash = ''
  for (const key of [...parsed.searchParams.keys()]) {
    const lower = key.toLowerCase()
    if (lower.startsWith('utm_') || TRACKING_QUERY_PARAMS.has(lower)) {
      parsed.searchParams.delete(key)
    }
  }
  let pathname = parsed.pathname.replace(/\/+$/, '')
  if (
    (parsed.hostname === 'github.com' || parsed.hostname === 'huggingface.co') &&
    pathname.endsWith('.git')
  ) {
    pathname = pathname.slice(0, -4).replace(/\/+$/, '')
  }
  parsed.pathname = pathname || '/'
  const serialized = parsed.toString()
  if (pathname === '' || pathname === '/') {
    return serialized.replace(/\/+$/, '')
  }
  return serialized
}

export function bookmarkUrlKey(raw) {
  return normalizeBookmarkUrl(raw).toLowerCase()
}

export function categoryFromFilePath(filePath) {
  const segments = String(filePath ?? '')
    .replace(/\\/g, '/')
    .split('/')
  for (let i = segments.length - 2; i >= 0; i -= 1) {
    const seg = segments[i]
    if (seg in CATEGORY_BY_BOT_DIR) return CATEGORY_BY_BOT_DIR[seg]
  }
  return null
}

function isIgnoredMetaUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl)
    const host = parsed.hostname.toLowerCase()
    if (IGNORED_HOSTS.has(host)) return true
    if (
      host === 'github.com' &&
      IGNORED_PATH_PREFIXES.some((prefix) => parsed.pathname.toLowerCase().startsWith(prefix))
    ) {
      return true
    }
    return false
  } catch {
    return true
  }
}

function extractFrontmatterDate(markdown, filePath) {
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)
  if (fmMatch) {
    const dateMatch = /^date:\s*['"]?(\d{4}-\d{2}-\d{2})['"]?\s*$/m.exec(fmMatch[1])
    if (dateMatch) return dateMatch[1]
  }
  const fileMatch = /(\d{4}-\d{2}-\d{2})/.exec(path.basename(filePath ?? ''))
  return fileMatch ? fileMatch[1] : new Date().toISOString().slice(0, 10)
}

function stripFrontmatter(markdown) {
  return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
}

function stripInlineMarkdown(text) {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractOwnerRepoSlug(name) {
  const trimmed = name.trim()
  const match = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/.exec(trimmed)
  return match ? match[1] : null
}

function collectAllUrls(sectionBody) {
  const urls = []
  const seen = new Set()
  const push = (raw) => {
    const normalized = normalizeBookmarkUrl(raw)
    if (!normalized) return
    const key = normalized.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    urls.push(normalized)
  }

  for (const match of sectionBody.matchAll(MARKDOWN_LINK_RE)) {
    push(match[1])
  }
  for (const match of sectionBody.matchAll(RAW_URL_RE)) {
    push(match[0])
  }
  return urls
}

function pickRepoRootScore(urlStr, category) {
  try {
    const parsed = new URL(urlStr)
    const host = parsed.hostname.toLowerCase()
    const parts = parsed.pathname.split('/').filter(Boolean)
    const isPreferredHost =
      category === 'huggingface' ? host === 'huggingface.co' : host === 'github.com'
    if (isPreferredHost && parts.length === 2) return 3
    if (isPreferredHost && parts.length > 2) return 2
    if (host === 'github.com' || host === 'huggingface.co') return 1
    return 0
  } catch {
    return -1
  }
}

function extractCanonicalUrl(sectionBody, headingName, category) {
  const slug = extractOwnerRepoSlug(headingName)
  const slugLower = slug ? slug.toLowerCase() : null

  // 1. Explicit label line (e.g., 仓库：..., 模型页：..., 模型卡：...)
  EXPLICIT_URL_LABEL_RE.lastIndex = 0
  for (const match of sectionBody.matchAll(EXPLICIT_URL_LABEL_RE)) {
    const candidate = normalizeBookmarkUrl(match[1] ?? match[2] ?? '')
    if (candidate && !isIgnoredMetaUrl(candidate)) {
      if (!slugLower) return candidate
      try {
        const parsed = new URL(candidate)
        if (parsed.pathname.toLowerCase().replace(/^\/+/, '').startsWith(slugLower)) {
          return candidate
        }
      } catch {
        // ignore
      }
      // Keep looking only if another labeled URL matches slug; otherwise remember first.
      const fallback = candidate
      for (const next of sectionBody.matchAll(EXPLICIT_URL_LABEL_RE)) {
        const nextUrl = normalizeBookmarkUrl(next[1] ?? next[2] ?? '')
        if (!nextUrl || isIgnoredMetaUrl(nextUrl)) continue
        try {
          const parsed = new URL(nextUrl)
          if (parsed.pathname.toLowerCase().replace(/^\/+/, '').startsWith(slugLower)) {
            return nextUrl
          }
        } catch {
          // ignore
        }
      }
      return fallback
    }
  }

  const allUrls = collectAllUrls(sectionBody).filter((u) => !isIgnoredMetaUrl(u))

  // 2. Any URL whose path matches the heading's owner/repo slug exactly
  if (slugLower) {
    const preferredHost = category === 'huggingface' ? 'huggingface.co' : 'github.com'
    const exactMatches = allUrls.filter((u) => {
      try {
        const parsed = new URL(u)
        const pathNorm = parsed.pathname.toLowerCase().replace(/^\/+/, '').replace(/\/+$/, '')
        return pathNorm === slugLower
      } catch {
        return false
      }
    })
    const hostExact = exactMatches.find((u) => new URL(u).hostname === preferredHost)
    if (hostExact) return hostExact
    if (exactMatches[0]) return exactMatches[0]
  }

  // 3. First preferred repo root URL
  const scored = allUrls
    .map((u, idx) => ({ u, idx, score: pickRepoRootScore(u, category) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
  if (scored[0]) return scored[0].u

  // 4. Synthesize canonical URL from owner/repo heading when section omits explicit link
  if (slug && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug)) {
    const host = category === 'huggingface' ? 'huggingface.co' : 'github.com'
    return `https://${host}/${slug}`
  }

  // 5. Fallback to first external URL
  return allUrls[0] ?? null
}

function extractDescription(summaryFromHeading, sectionBody) {
  const cleanedSummary = stripInlineMarkdown(summaryFromHeading ?? '')
  if (cleanedSummary) return cleanedSummary.slice(0, 500)

  const introMatch = /\*\*介绍\*\*\s*\r?\n([\s\S]*?)(?:\r?\n\s*\r?\n|\r?\n\*\*|$)/.exec(sectionBody)
  if (introMatch) {
    const text = stripInlineMarkdown(introMatch[1])
    if (text) return text.slice(0, 500)
  }

  const firstParagraph = sectionBody
    .split(/\r?\n\s*\r?\n/)
    .map((p) => stripInlineMarkdown(p))
    .find((p) => p && !p.startsWith('![') && !/^https?:\/\//.test(p))
  return (firstParagraph ?? '').slice(0, 500)
}

function splitHeading(rawHeading) {
  const normalized = rawHeading.trim()
  const match = /^(.+?)\s+[—–-]\s+(.+)$/.exec(normalized)
  if (match) {
    return { name: match[1].trim().slice(0, 120), summary: match[2].trim() }
  }
  return { name: normalized.slice(0, 120), summary: '' }
}

export function parseWeeklyMarkdown(markdown, { filePath = '', category } = {}) {
  const resolvedCategory = category ?? categoryFromFilePath(filePath)
  if (!resolvedCategory) {
    throw new Error(`无法从路径推断书签分类: ${filePath}`)
  }
  const added = extractFrontmatterDate(markdown, filePath)
  const body = stripFrontmatter(markdown)
  const sections = body.split(/^##\s+/m).slice(1)
  const items = []

  for (const rawSection of sections) {
    const newlineIdx = rawSection.indexOf('\n')
    const headingLine = (newlineIdx === -1 ? rawSection : rawSection.slice(0, newlineIdx)).trim()
    const sectionBody = newlineIdx === -1 ? '' : rawSection.slice(newlineIdx + 1)

    const numbered = /^\d+\.\s+(.+)$/.exec(headingLine)
    if (!numbered) continue

    const { name, summary } = splitHeading(numbered[1])
    const url = extractCanonicalUrl(sectionBody, name, resolvedCategory)
    if (!url) continue

    const description = extractDescription(summary, sectionBody) || name
    items.push({
      name,
      description,
      url,
      category: resolvedCategory,
      added,
      visible: true,
    })
  }

  return items
}

export function collectWeeklyBookmarkFiles(contentRoot) {
  const files = []
  for (const botDir of Object.keys(CATEGORY_BY_BOT_DIR)) {
    const dirPath = path.join(contentRoot, botDir)
    let entries
    try {
      entries = readdirSync(dirPath, { withFileTypes: true })
    } catch {
      continue
    }
    const dirFiles = entries
      .filter((entry) => entry.isFile() && WEEKLY_FILE_PATTERN.test(entry.name))
      .map((entry) => path.join(dirPath, entry.name))
      .sort()
    files.push(...dirFiles)
  }
  return files.sort((a, b) => {
    const dateA = path.basename(a).slice(0, 10)
    const dateB = path.basename(b).slice(0, 10)
    return dateA.localeCompare(dateB) || a.localeCompare(b)
  })
}

export function parseAndDeduplicateFiles(filePaths, { contentRoot } = {}) {
  const byKey = new Map()
  let rawCount = 0
  let duplicatesRemoved = 0
  const parsedFiles = []

  for (const rawPath of filePaths) {
    const normalized = rawPath.replace(/\\/g, '/')
    if (!WEEKLY_FILE_PATTERN.test(normalized)) continue
    const category = categoryFromFilePath(normalized)
    if (!category) continue

    const resolvedPath =
      path.isAbsolute(rawPath) || !contentRoot ? rawPath : path.resolve(contentRoot, '..', rawPath)
    const markdown = readFileSync(resolvedPath, 'utf8')
    const items = parseWeeklyMarkdown(markdown, { filePath: normalized, category })
    parsedFiles.push(normalized)
    rawCount += items.length

    for (const item of items) {
      const key = bookmarkUrlKey(item.url)
      const existing = byKey.get(key)
      if (!existing) {
        byKey.set(key, item)
        continue
      }
      duplicatesRemoved += 1
      const earliestAdded = item.added < existing.added ? item.added : existing.added
      const newer = item.added >= existing.added ? item : existing
      byKey.set(key, {
        ...newer,
        url: existing.url,
        added: earliestAdded,
        description: newer.description || existing.description,
        name: newer.name || existing.name,
      })
    }
  }

  const items = [...byKey.values()].sort(
    (a, b) => b.added.localeCompare(a.added) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name),
  )
  const countsByCategory = {
    github: 0,
    huggingface: 0,
    skill: 0,
  }
  for (const item of items) {
    countsByCategory[item.category] = (countsByCategory[item.category] ?? 0) + 1
  }

  return {
    files: parsedFiles,
    rawCount,
    duplicatesRemoved,
    items,
    countsByCategory,
  }
}

export async function syncBookmarksViaMcp({
  endpoint,
  token,
  items,
  onDuplicate = 'skip',
  batchSize = 50,
  fetchImpl = fetch,
}) {
  if (!endpoint) throw new Error('缺少 MCP endpoint URL')
  if (!token) throw new Error('缺少 VORK_PUBLISH_TOKEN')

  const summary = {
    total: items.length,
    created: 0,
    updated: 0,
    skipped: 0,
    batches: 0,
  }

  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize)
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: summary.batches + 1,
        method: 'tools/call',
        params: {
          name: 'upsert_oss_bookmarks',
          arguments: {
            items: batch,
            onDuplicate,
          },
        },
      }),
    })

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(`MCP 请求失败 (HTTP ${response.status}): ${text.slice(0, 300)}`)
    }

    const payload = await response.json()
    if (payload?.error) {
      throw new Error(`MCP JSON-RPC 错误: ${payload.error.message ?? JSON.stringify(payload.error)}`)
    }
    if (payload?.result?.isError) {
      const detail = payload.result.content?.[0]?.text ?? '未知工具错误'
      throw new Error(`upsert_oss_bookmarks 返回错误: ${detail}`)
    }

    const structured =
      payload?.result?.structuredContent ??
      (() => {
        const text = payload?.result?.content?.[0]?.text
        if (!text) return null
        try {
          return JSON.parse(text)
        } catch {
          return null
        }
      })()

    summary.batches += 1
    summary.created += Number(structured?.created ?? 0)
    summary.updated += Number(structured?.updated ?? 0)
    summary.skipped += Number(structured?.skipped ?? 0)
  }

  return summary
}
