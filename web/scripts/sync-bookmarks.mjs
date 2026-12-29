import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  collectWeeklyBookmarkFiles,
  parseAndDeduplicateFiles,
  syncBookmarksViaMcp,
} from './weekly-bookmarks.mjs'

const DEFAULT_ENDPOINT = 'https://api.vorkweb.cn/api/v1/mcp'
const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, '../..')
const contentRoot = path.join(repoRoot, 'content')

function parseArgs(argv) {
  let all = false
  let dryRun = false
  let onDuplicate = 'skip'
  let endpoint = process.env.VORK_MCP_URL || DEFAULT_ENDPOINT
  const files = []

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--all') {
      all = true
    } else if (arg === '--dry-run') {
      dryRun = true
    } else if (arg.startsWith('--on-duplicate=')) {
      onDuplicate = arg.slice('--on-duplicate='.length)
    } else if (arg.startsWith('--endpoint=')) {
      endpoint = arg.slice('--endpoint='.length)
    } else if (arg === '--files') {
      for (let j = i + 1; j < argv.length; j += 1) {
        if (argv[j].startsWith('--')) break
        files.push(argv[j])
        i = j
      }
    }
  }

  if (onDuplicate !== 'skip' && onDuplicate !== 'update') {
    throw new Error(`无效的 --on-duplicate 参数: ${onDuplicate}（仅支持 skip 或 update）`)
  }

  return { all, dryRun, onDuplicate, endpoint, files }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const targetFiles = args.all ? collectWeeklyBookmarkFiles(contentRoot) : args.files

  if (!targetFiles.length) {
    console.log('未指定或未发现可同步的周报文件，跳过。')
    return
  }

  const parsed = parseAndDeduplicateFiles(targetFiles, { contentRoot })
  if (!parsed.files.length) {
    console.log('传入路径中没有符合规范的周报文件（github/huggingface/skills *weekly.md），跳过。')
    return
  }

  console.log(
    `解析周报文件 ${parsed.files.length} 份：原始条目 ${parsed.rawCount} 条，本地去重移除 ${parsed.duplicatesRemoved} 条，待同步 ${parsed.items.length} 条（github: ${parsed.countsByCategory.github}, huggingface: ${parsed.countsByCategory.huggingface}, skill: ${parsed.countsByCategory.skill}）。`,
  )

  if (args.dryRun) {
    console.log('DRY RUN 模式：未发送网络请求。前 5 条示例：')
    console.log(JSON.stringify(parsed.items.slice(0, 5), null, 2))
    return
  }

  const token = process.env.VORK_PUBLISH_TOKEN?.trim()
  if (!token) {
    throw new Error('缺少环境变量 VORK_PUBLISH_TOKEN（需具备 article:write 权限的发布令牌）')
  }

  const summary = await syncBookmarksViaMcp({
    endpoint: args.endpoint,
    token,
    items: parsed.items,
    onDuplicate: args.onDuplicate,
  })
  console.log(
    `同步完成（共 ${summary.batches} 批）：total=${summary.total}, created=${summary.created}, updated=${summary.updated}, skipped=${summary.skipped}`,
  )
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
