<div align="center">

# agent-daily

Grok Bot 每日推送自动归档与公开日刊看板 · VitePress + GitHub Actions

[在线看板](https://skyiimaple.github.io/agent-daily/) · [快速上手](#快速上手) · [Bot 写入规范](./content/README.md) · [License](./LICENSE)

</div>

<br />

## 核心特性

- **按来源自动归档**：不同 Bot 直写独立子目录（[`content/`](./content/)），按日期持续沉淀「热点早报」「热点晚报」「招聘雷达」等每日摘要。
- **推送即发布**：Bot 提交 Markdown 至 `main` 后，GitHub Actions 自动构建仓库内 VitePress 站点（[`web/`](./web/)）并发布公开看板。
- **URL 安全路径映射**：构建时自动将 `content/` 同步至 `web/digests/`，文件名中的空格自动转为短横线（如 `2026-09-10 08:30.md` → `/hotspot-morning/2026-09-10-08-30.html`），并忽略 `_example.md` 与 `.gitkeep`。

## 快速上手

```bash
cd web
npm install
npm run docs:dev
```

> 启动后访问 `http://localhost:5173/`；生产构建执行 `npm run docs:build`（产物输出至 `web/.vitepress/dist`）。更多站点配置见 [`web/README.md`](./web/README.md)。

## 来源清单与部署说明

<details>
<summary>查看 Bot 来源清单、写入约定与部署方式</summary>

<br />

### Bot 来源清单

| 名称 | `bot-id` | 说明 |
| --- | --- | --- |
| 热点早报 | `hotspot-morning` | 工作日早晨热点摘要 |
| 热点晚报 | `hotspot-evening` | 晚间热点摘要 |
| 招聘雷达 | `job-radar` | 广州 / 深圳前端社招 |

### Bot 写入约定

- **文件路径**：`content/<bot-id>/YYYY-MM-DD.md`（同日多次推送使用 `YYYY-MM-DD HH:mm.md`；GitHub / Hugging Face / Skills 类摘要使用 `YYYY-MM-DD daily.md` 或 `YYYY-MM-DD weekly.md`）。
- **提交规范**：`content(<bot-id>): YYYY-MM-DD`，默认直写 `main` 分支，完整规范见 [`content/README.md`](./content/README.md)。

### 部署方式

- **GitHub Pages（首选）**：推送 `main` 后由 [`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml) 自动部署，`base` 为 `/agent-daily/`（需在仓库 **Settings → Pages → Source** 选择 **GitHub Actions**）。
- **Vercel（备选）**：Root Directory 设为 `web`，Build Command 为 `npm run docs:build`，Output Directory 为 `.vitepress/dist`，环境变量 `VITEPRESS_BASE=/`。

</details>

## License

[MIT](./LICENSE)
