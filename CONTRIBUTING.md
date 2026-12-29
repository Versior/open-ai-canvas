# 贡献指南

感谢参与 Open AI Canvas。提交改动前，请先确认相关 Issue 或用简短说明描述问题、目标和外部行为变化。

## 开发环境

- 前端：Bun、Vite、React、TypeScript。
- 后端：Go、Gin、GORM、SQLite。
- Versior 本机使用 Vite 热更新前端，复用已有后端和 Agent 产物。正式镜像由 GitHub Actions 构建，见[二开仓库同步](#versior-二开仓库同步)。

不要提交 `.env`、数据库、数据目录、生成产物、编辑器配置或真实 API/OSS 密钥。新增配置项时只在 `.env.example` 中提供无敏感信息的说明。

### Windows：重启已接入原管理员的本地测试环境

仅用于已经备份、迁移并核对过的副本。已有服务就绪时直接复用；以下命令仅在维护者要求重启时使用。两个 PowerShell 都从仓库根目录开始。使用同一版本、来源已核对的后端可执行文件和前端 `web/dist`；如缺少则停止，不改用 `go run`、Vite 开发模式或本地构建。不要用指向另一份数据目录的默认启动脚本。

```powershell
# 窗口一：后端。缺文件即停止，不新建空库或密钥。
$ErrorActionPreference = 'Stop'
$data = (Resolve-Path -LiteralPath '.local/admin-data-workbench').Path
foreach ($item in @('open_ai_canvas.db', '.settings-key', 'plugin_registry.json', 'official-plugin-set')) {
    if (!(Test-Path -LiteralPath (Join-Path $data $item))) { throw "缺少 $item，停止启动" }
}
$env:CANVAS_BACKEND_DATA_DIR = $data
$env:CANVAS_OFFICIAL_PLUGIN_DIR = Join-Path $data 'official-plugin-set'
$env:CANVAS_DATABASE_DRIVER = 'sqlite'
$env:DATABASE_URL = $null
$env:CANVAS_BACKEND_ADDR = '127.0.0.1:8080'
$server = (Resolve-Path -LiteralPath (Read-Host '已核对的后端可执行文件路径')).Path
Set-Location -LiteralPath backend
& $server
```

```powershell
# 窗口二：只提供已有静态文件，不加载开发配置，也不重新打包。
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath web
if (!(Test-Path -LiteralPath 'dist/index.html' -PathType Leaf)) { throw '缺少前端产物，停止预览' }
node --input-type=module -e "import { preview } from 'vite'; await preview({ configFile:false, envFile:false, preview:{ host:'127.0.0.1', port:3000, strictPort:true, proxy:{ '/api':{ target:'http://127.0.0.1:8080', ws:true } } } });"
```

分别访问 `http://127.0.0.1:8080/api/health/ready` 和 `http://127.0.0.1:3000/api/health/ready`，确认两边的 `data.ready` 都是 `true`。在 `http://127.0.0.1:3000/login` 用原管理员登录；在“系统渠道”核对渠道模型，再进入画布核对旧项目。“前台模型”是另一类配置，其数量不能用来判断渠道模型是否丢失。

## 提交要求

- 保持改动聚焦，沿用现有目录职责、命名和错误处理风格。
- 写路径必须明确失败；不可用默认值掩盖保存、权限、生成或删除错误。
- 后端对象读取必须同时校验当前用户和资源归属。
- 涉及上传、外部请求或模型调用时，必须说明大小、频率、费用和 SSRF 边界。
- 用户可见文案使用中文；核心业务入口和安全边界使用简短中文注释说明原因。
- 界面改动同时验收 UX、DX 和 AX：用户能在没有标语或重复说明的情况下完成操作；实现复用同一套字段、校验和保存逻辑；键盘和自动化能按角色、名称、状态完成同一路径。删文案后仍难理解就改布局，不删字段单位、错误反馈或危险操作确认。回归覆盖取消不写入、保存后刷新及原有配置不被重置。

## 质量检查与合并

以下是 CI 检查口径，不是 Versior 本机的构建步骤。检查命令以 `.github/workflows/quality.yml` 为准。`bun run build` 只做类型检查和打包，不会运行 lint、单元测试或浏览器 E2E；不能用构建成功代替 Web checks 通过。

- 前端使用 Bun 1.3.9 和 `bun install --frozen-lockfile`，执行 `bun run typecheck`、`bun run lint`、`bun run test`、`bun run test:previs:e2e`（均在 `web/` 下）。E2E 需要 Chrome/Chromium，可用 `CHROME_BIN` 指定。改动文件另做 Prettier 检查；CI 用 `web/scripts/check-changed-formatting.mjs` 检查提交差异。
- 后端在 `backend/` 下运行 `gofmt -l .` 并修复列出的文件，再运行 `go test -json -timeout=20m ./...`。完整测试需要 Node 22.19.0、`backend/agent-runtime/pi/` 中的 `npm ci --omit=dev --ignore-scripts`、`redis-server` 和独立的 PostgreSQL 测试库；连接通过 `CANVAS_TEST_POSTGRES_DSN` 提供。缺少服务导致用例跳过时，不能声称与 Backend checks 等价。
- CSS、组件结构、路由或协议变动时，同时核对相邻回归测试。测试应表达当前约定；不要为了通过旧断言恢复已修复的行为，也不要直接跳过失败用例。
- 合并、解决冲突或同步主干后，针对最终代码重新验证。先确认 `git status` 无未解决冲突、`git diff --check` 通过，再查看该提交的 CI 结果；旧提交的成功不能代表新提交通过。
- Web checks、Backend checks 或 Payment plugin artifacts 失败时，先定位并修复。即使失败来自主干遗留问题，也不能将红色检查视为可忽略的背景噪声。

Pull Request 应包含改动摘要、风险、验证方式和必要截图，并分别写明已执行、未执行或因环境跳过的检查。提交即表示你有权按本项目 MITNC-1.1 许可证（详见 LICENSE）贡献相关代码或素材，并保留已有上游署名和许可证通知。


### Versior 二开仓库同步

- 每次源码修改先同步到 `http://127.0.0.1:3000/`，核对实际运行版本，将已测、未测和失败项交给维护者。只有维护者验收通过并明确要求推送**本次更新**后，才允许推送分支、临时标签或触发二开仓库 CI。
- 本机只运行一套测试环境。前端复用现有 Bun 依赖，并通过 Node.js 运行 Vite 源码热更新，监听 `127.0.0.1:3000`。通过 `VITE_API_PROXY_TARGET=http://127.0.0.1:8080` 连接现有后端，启动时用 `CANVAS_BUILD_COMMIT` 记录待测提交。后端、Agent 有改动时只更新涉及的服务。复用 SQLite、素材和缓存，验证启动后清理测试环境闲置的旧前端版本和缓存。
- `origin` 指向 `Versior/open-ai-canvas`，`upstream` 指向 `ddcat-ai/open-ai-canvas`。在现有 `main` 合并 `upstream/main`、解决冲突并验证最终提交；分支更新只快进推送到 `origin/main`，不另开分支、不强推、不向上游推送。
- 新提交的作者和提交者用 `Versior` 和该账号的 GitHub noreply 邮箱，只配置当前仓库，不改写历史。推送前用 `gh api user --jq .login` 核对登录账号。
- 获准推送本次更新后，在 Fork 给候选提交推送临时标签 `sync-check-<sha>`，再通过 `gh workflow run publish-images.yml -R Versior/open-ai-canvas --ref sync-check-<sha> -f preview=false` 手动预检（将 `<sha>` 替换为候选提交 SHA）。标签不得以 `v` 开头，否则会进入版本发布流程。预检只发布 SHA 镜像，不更新 `latest`、预览标签或 GitHub Release。确认运行的 `headSha` 等于候选提交且整轮成功后，快进推送同一提交，删除临时标签，再确认正式运行已更新 Web、Backend 和 Agent 的 `latest`。
- 镜像发布不是部署。测试环境只保留一套，使用已配置模型的测试数据库；更新前后端及 Agent 后单独做冒烟验证，不提交数据库、配置或凭据。
- 本地接入已有账号时，先备份，再在 Git 忽略的数据副本上迁移。SQLite、配套 `.settings-key`、插件登记文件及包、`resources/` 原件要分别核对；遇到同版本插件摘要冲突，只采用与登记摘要一致的原包，不关闭校验。前后端仅监听回环地址，分别验证 `/api/health/ready` 和前端代理。已有会话过期时由维护者在本地页面登录，不重置密码；库中有素材记录不代表原件已恢复。
- 画布电商工具按「一项功能一个独立节点」开发。素材、参数、产出随节点独立保存；左栏点击、键盘或拖放只建草稿。涉及生成时复用画布既有模型、张数、画质及费用流程；本地导出不显示无效的模型参数。每项分别记录交互、真实文件和实际模型验收，见[画布节点实施方案](docs/plans/canvas-ai-node-product-plan.md)。
