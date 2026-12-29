import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  bookmarkUrlKey,
  collectWeeklyBookmarkFiles,
  normalizeBookmarkUrl,
  parseAndDeduplicateFiles,
  parseWeeklyMarkdown,
  syncBookmarksViaMcp,
} from './weekly-bookmarks.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const contentRoot = path.resolve(scriptDir, '../../content')

test('normalizes bookmark URLs consistently with vork-server', () => {
  assert.equal(
    normalizeBookmarkUrl('https://GitHub.com/Foo/Bar.git/?utm_source=weekly#readme'),
    'https://github.com/Foo/Bar',
  )
  assert.equal(
    normalizeBookmarkUrl('https://huggingface.co/Cloudflare/clef。'),
    'https://huggingface.co/Cloudflare/clef',
  )
  assert.equal(
    bookmarkUrlKey('https://github.com/Foo/Bar/'),
    bookmarkUrlKey('https://github.com/foo/bar.git?ref=abc'),
  )
})

test('prefers explicit label URL and exact slug match over sibling models', () => {
  const md = `---
bot: huggingface-weekly
title: 2026-10-12 Hugging Face 周报
date: 2026-10-12
source: grok-bot
---

## 1. Cloudflare/clef — 输出概率而非文本的 27B 决策模型

**介绍**
同族还有更快的 [clef-flash](https://huggingface.co/Cloudflare/clef-flash)（9B）。

**用法**
模型：[Cloudflare/clef](https://huggingface.co/Cloudflare/clef) · Flash：[Cloudflare/clef-flash](https://huggingface.co/Cloudflare/clef-flash)
`
  const items = parseWeeklyMarkdown(md, {
    filePath: 'content/huggingface/2026-10-12 weekly.md',
  })
  assert.equal(items.length, 1)
  assert.equal(items[0].name, 'Cloudflare/clef')
  assert.equal(items[0].url, 'https://huggingface.co/Cloudflare/clef')
  assert.equal(items[0].category, 'huggingface')
  assert.equal(items[0].added, '2026-10-12')
  assert.equal(items[0].visible, true)
})

test('synthesizes GitHub URL from owner/repo heading when section omits URL', () => {
  const md = `---
bot: skills-weekly
title: 2026-11-02 Skills 周报
date: 2026-11-02
source: grok-bot
---

## 3. cloudflare/security-audit-skill — Cloudflare 安全审计 Skill

**介绍**
多阶段安全审计 skill。
`
  const items = parseWeeklyMarkdown(md, {
    filePath: 'content/skills/2026-11-02 weekly.md',
  })
  assert.equal(items.length, 1)
  assert.equal(items[0].url, 'https://github.com/cloudflare/security-audit-skill')
  assert.equal(items[0].category, 'skill')
})

test('parses and deduplicates all existing historical weekly digests in content/', () => {
  const files = collectWeeklyBookmarkFiles(contentRoot)
  assert.ok(files.length >= 30, `expected >= 30 weekly files, got ${files.length}`)

  const result = parseAndDeduplicateFiles(files, { contentRoot })
  assert.ok(result.items.length > 0)
  assert.equal(result.rawCount - result.duplicatesRemoved, result.items.length)
  assert.ok(result.countsByCategory.github > 0)
  assert.ok(result.countsByCategory.huggingface > 0)
  assert.ok(result.countsByCategory.skill > 0)

  const seenKeys = new Set()
  for (const item of result.items) {
    assert.match(item.url, /^https?:\/\//i, `invalid url for ${item.name}: ${item.url}`)
    assert.match(item.added, /^\d{4}-\d{2}-\d{2}$/, `invalid date for ${item.name}`)
    assert.ok(['github', 'huggingface', 'skill'].includes(item.category))
    assert.equal(item.visible, true)
    assert.ok(item.name.length > 0 && item.description.length > 0)
    const key = bookmarkUrlKey(item.url)
    assert.equal(seenKeys.has(key), false, `duplicate key left: ${key}`)
    seenKeys.add(key)
  }
})

test('batches upsert_oss_bookmarks MCP calls and propagates tool errors', async () => {
  const calls = []
  const items = [
    {
      name: 'a',
      description: 'desc a',
      url: 'https://github.com/org/a',
      category: 'github',
      added: '2026-12-21',
      visible: true,
    },
    {
      name: 'b',
      description: 'desc b',
      url: 'https://huggingface.co/org/b',
      category: 'huggingface',
      added: '2026-12-21',
      visible: true,
    },
    {
      name: 'c',
      description: 'desc c',
      url: 'https://github.com/org/c',
      category: 'skill',
      added: '2026-12-21',
      visible: true,
    },
  ]

  const summary = await syncBookmarksViaMcp({
    endpoint: 'https://api.example.com/api/v1/mcp',
    token: 'vork_pub_test',
    items,
    batchSize: 2,
    onDuplicate: 'skip',
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body)
      calls.push({ url, auth: init.headers.Authorization, body })
      const count = body.params.arguments.items.length
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            isError: false,
            structuredContent: { total: count, created: count - 1, updated: 0, skipped: 1 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
  })

  assert.equal(calls.length, 2)
  assert.equal(calls[0].auth, 'Bearer vork_pub_test')
  assert.equal(calls[0].body.params.name, 'upsert_oss_bookmarks')
  assert.equal(summary.batches, 2)
  assert.equal(summary.created, 1)
  assert.equal(summary.skipped, 2)

  await assert.rejects(
    () =>
      syncBookmarksViaMcp({
        endpoint: 'https://api.example.com/api/v1/mcp',
        token: 'vork_pub_test',
        items: items.slice(0, 1),
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: { isError: true, content: [{ type: 'text', text: 'FORBIDDEN' }] },
            }),
            { status: 200 },
          ),
      }),
    /FORBIDDEN/,
  )
})
