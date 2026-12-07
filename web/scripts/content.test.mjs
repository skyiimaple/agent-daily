import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createMarkdownRenderer } from 'vitepress'
import {
  slugFromFilename,
  isPublishableMarkdown,
  dateSortKey,
  CONTENT_SRC,
  CONTENT_DEST,
} from './content.mjs'
import { syncContent, copyBotAssets } from './sync-content.mjs'
import {
  IGNORE_DEAD_LINKS,
  isIgnoredLocalhostLink,
  isLocalhostDeadLinkCandidate,
  urlCheckedForDeadLink,
} from './localhost-links.mjs'

test('slug: spaces and time in filename', () => {
  assert.equal(slugFromFilename('2026-09-10 08:30.md'), '2026-09-10-08-30')
  assert.equal(slugFromFilename('2026-09-09 20:30.md'), '2026-09-09-20-30')
  assert.equal(slugFromFilename('2026-09-10.md'), '2026-09-10')
  assert.equal(slugFromFilename('2026-10-10 daily.md'), '2026-10-10-daily')
  assert.equal(slugFromFilename('2026-10-13 weekly.md'), '2026-10-13-weekly')
})

test('skip unpublished files', () => {
  assert.equal(isPublishableMarkdown('_example.md'), false)
  assert.equal(isPublishableMarkdown('.gitkeep'), false)
  assert.equal(isPublishableMarkdown('README.md'), false)
  assert.equal(isPublishableMarkdown('2026-09-10.md'), true)
  assert.equal(isPublishableMarkdown('2026-09-10 08:30.md'), true)
  assert.equal(isPublishableMarkdown('2026-10-10 daily.md'), true)
})

test('newer timed digest sorts after same-day file', () => {
  const morning = dateSortKey('2026-09-10', '2026-09-10.md')
  const timed = dateSortKey('2026-09-10 08:30', '2026-09-10 08:30.md')
  assert.ok(timed > morning)
})

test('sync copies bot assets next to digests', () => {
  // Real content/github has assets; sync into digests and assert a known file.
  const bots = syncContent()
  const github = bots.find((b) => b.botId === 'github')
  assert.ok(github, 'github bot present')
  const daily = github.items.find((i) => i.slug === '2026-10-10-daily')
  assert.ok(daily, '2026-10-10 daily slug maps to 2026-10-10-daily')
  assert.ok(
    fs.existsSync(path.join(CONTENT_DEST, 'github', '2026-10-10-daily.md')),
    'digest md copied under slug name',
  )
  const asset = path.join(
    CONTENT_DEST,
    'github',
    'assets',
    '2026-10-10',
    'adk-python-multiagent.png',
  )
  assert.ok(fs.existsSync(asset), `expected asset at ${asset}`)
  assert.equal(copyBotAssets('github'), true)
  assert.equal(copyBotAssets('__no_such_bot__'), false)
})

/** Mask fenced and inline code so placeholders inside spans are ignored. */
function maskCode(text) {
  const mask = (chunk) => chunk.replace(/[^\n]/g, ' ')
  return text
    .replace(/```[\s\S]*?```/g, mask)
    .replace(/~~~[\s\S]*?~~~/g, mask)
    .replace(/`[^`\n]*`/g, mask)
}

function rawOpenTags(text) {
  const hits = []
  const lines = maskCode(text).split('\n')
  const tagRe = /<([A-Za-z][\w:-]*)\b[^>\n]*?>/g
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/<(?:https?:\/\/|mailto:)[^>\n]+>/gi, ' ')
    for (const match of line.matchAll(tagRe)) {
      if (match[0].endsWith('/>')) continue
      hits.push(`${i + 1}:${match.index + 1} ${match[0]}`)
    }
  }
  return hits
}

test('publishable digests have no raw HTML tags outside code', () => {
  const hits = []
  for (const bot of fs.readdirSync(CONTENT_SRC, { withFileTypes: true })) {
    if (!bot.isDirectory()) continue
    const botDir = path.join(CONTENT_SRC, bot.name)
    for (const name of fs.readdirSync(botDir)) {
      if (!isPublishableMarkdown(name)) continue
      const file = path.join(botDir, name)
      for (const hit of rawOpenTags(fs.readFileSync(file, 'utf8'))) {
        hits.push(`${path.relative(CONTENT_SRC, file)}:${hit}`)
      }
    }
  }
  assert.deepEqual(
    hits,
    [],
    'Wrap placeholders like <project> in a code span so VitePress does not parse them as tags:\n' +
      hits.join('\n'),
  )
})

test('pages config ignores localhost links and still checks in-site links', async () => {
  const configSrc = fs.readFileSync(
    new URL('../.vitepress/config.mts', import.meta.url),
    'utf8',
  )
  assert.match(configSrc, /ignoreDeadLinks:\s*IGNORE_DEAD_LINKS/)
  assert.equal(IGNORE_DEAD_LINKS, 'localhostLinks')

  const vitepressDir = new URL('../node_modules/vitepress/dist/node/', import.meta.url)
  const chunk = fs
    .readdirSync(vitepressDir)
    .filter((name) => name.endsWith('.js'))
    .map((name) => fs.readFileSync(new URL(name, vitepressDir), 'utf8'))
    .find((src) => src.includes('localhostLinks'))
  assert.ok(chunk, 'vitepress build still special-cases localhost links')
  assert.match(chunk, /ignoreDeadLinks === "localhostLinks"/)
  assert.match(chunk, /startsWith\("\/\/localhost:"\)/)
  assert.match(chunk, /startsWith\("\/\/localhost"\)/)

  const md = await createMarkdownRenderer(path.resolve('.'), {}, '/')
  const env = {}
  md.render(
    [
      '打开 http://localhost:3000。',
      '打开 http://localhost:8090，先在设置里填 API Key。',
      '见 [健康检查](https://localhost:8080/health)。',
      '见 [带斜杠](http://localhost:3000/)。',
      '见 [带查询](http://localhost:5273/?x=1)。',
      '行内代码 `http://localhost:4000` 不是链接。',
      '见 [本机 IP](http://127.0.0.1:7788)。',
      '见 [仓库](https://github.com/skyiimaple/agent-daily)。',
      '见 [缺失](./no-such-page)。',
    ].join('\n\n'),
    env,
  )
  const links = env.links ?? []
  const localhost = links.filter((url) => isLocalhostDeadLinkCandidate(url))
  assert.ok(
    localhost.length >= 4,
    `expected bare and markdown localhost URLs to be dead-link candidates, got ${JSON.stringify(links)}`,
  )
  for (const url of localhost) {
    assert.equal(
      isIgnoredLocalhostLink(urlCheckedForDeadLink(url)),
      true,
      url,
    )
  }
  assert.equal(
    links.some((url) => url.includes('4000')),
    false,
    'inline code must not become a dead link',
  )
  assert.equal(
    links.some((url) => url.includes('127.0.0.1')),
    false,
    'VitePress does not dead-check 127.0.0.1; do not pretend that it does',
  )
  assert.equal(
    links.some((url) => url.includes('github.com')),
    false,
  )
  const internal = links.filter((url) => url.includes('no-such-page'))
  assert.equal(internal.length, 1)
  assert.equal(isIgnoredLocalhostLink(urlCheckedForDeadLink(internal[0])), false)
})

function buildSite() {
  return spawnSync(
    process.execPath,
    [path.resolve('node_modules/vitepress/bin/vitepress.js'), 'build', '.'],
    {
      cwd: path.resolve('.'),
      env: { ...process.env, VITEPRESS_BASE: '/agent-daily/' },
      encoding: 'utf8',
    },
  )
}

function buildOutput(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`
}

test('a newly pasted bare localhost URL does not fail the pages build', () => {
  const file = path.join(CONTENT_SRC, 'github', '2099-01-01 daily.md')
  fs.writeFileSync(file, '# guard\n\n打开 http://localhost:3999。\n')
  try {
    const result = buildSite()
    assert.equal(result.status, 0, buildOutput(result))
  } finally {
    fs.rmSync(file, { force: true })
  }
})

test('an in-site dead link still fails the pages build', () => {
  const file = path.join(CONTENT_SRC, 'github', '2099-01-02 daily.md')
  fs.writeFileSync(file, '# guard\n\n见 [缺失](./no-such-page)。\n')
  try {
    const result = buildSite()
    const output = buildOutput(result)
    assert.notEqual(result.status, 0, output)
    assert.match(output, /dead link/)
    assert.match(output, /no-such-page/)
  } finally {
    fs.rmSync(file, { force: true })
  }
})
