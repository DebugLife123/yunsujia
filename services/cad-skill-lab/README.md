# 云速佳 · CAD Skill 本地实验室

> 本分支的独立、单用户验证入口。不是生产服务，不替换原设计工作台。
> 最小范围：户型资料 → 本地 Codex 执行本地适配的 Skill → 网页问答 → 一张鸟瞰 → 原版检查后预览。

## 启动

在仓库根目录执行：

```powershell
npm run dev:skill-lab
```

浏览器打开 `http://127.0.0.1:4186`。无需启动主站、Java、数据库或 Docker。
关闭终端中的服务即可停止本地入口；不会修改线上。不要将这个端口代理到公网。

首次运行时，Codex 可能在网页请求读取 Skill 或运行 Python 的单次工具授权；核对所列路径和命令后选择“允许一次”。不要授权访问无关文件或凭据。

上传户型图、填写需求，点击“创建并开始验证”即可。默认生成一张鸟瞰；也可选“仅验证识别与问答”，不调用图片服务。图纸和需求由本机配置的远程 API 处理，不再逐项勾选或手填预算。本地不统计金额，不代表服务商免费。

## 已复用的内容

- 基于 v1.5.13（64 个文件），仓库中的 Skill 已更新默认签单、待审稿与中转授权流程；本地执行模式仍兼容。`vendor/manifest.upstream.json` 保留原包哈希，启动时按 `vendor/manifest.json` 校验实际安装的文件。
- 使用 `doctor.py` 离线检查和 `project_tool.py init --recognition` 初始化。新生图任务记录通道、模型和上传文件摘要；仅识别任务不授予生图权限。
- Codex 通过显式 `skill` 输入加载 Skill，并按需读取其参考资料、模板，执行识别核清、工单、复核及客户确认。
- 图片调用执行本地适配的 `relay.py probe/render`，不裁掉参考图，不降级为纯文生图，不自动重试。
- 网页发布和每次下载前都运行原版 `production preview`，检查当前鸟瞰文件和来源摘要。审核依据变化即拒绝下载。
- 模型说“完成”不等于方案验收完成；网页显示“本轮结束 · 可继续”。审核通过与客户批准分别记录。

Skill 是执行规范和辅助脚本，不是准确率保证。保留原包严格审核意味着有结构疑点时仍会暂停；它没有改变正式工作台的自主采用规则。

## 本机配置

### Codex 推理

启动时读取 `CODEX_HOME/config.toml`（默认用户目录 `.codex`），仅复制模型选择和 model_providers 配置到独立运行目录。已有 `auth.json` 如存在也复制到该忽略目录。不改用户原配置。

不继承原配置中的 MCP、插件、hooks、全局 instructions 或其他项目配置。仅给本任务注册四个受控动态工具。使用 `workspace-write` 与 `on-request`，命令/文件权限请求在网页显示并由用户决定，不自动批准全盘访问。原生未知权限请求拒绝。

独立运行环境与分任务目录**不是多租户强隔离**：本地 Codex 仍运行在当前系统用户下，其读权限、网络和审批能力受 CLI/操作系统约束。不得在此版本接入不受信任的多人用户或暴露到公网。

### 图片 API

配置合并顺序：仓库 `.env` → 进程环境 → 本服务 `.env.local`（后者优先）。公开配置传给 Codex，用于原版 `begin` 锁定工单；图片密钥只注入固定的 relay 子进程，不发送到浏览器、不传给 Codex 子进程。

| 用途 | 优先配置 | 兼容现有项目配置 |
|---|---|---|
| 图片地址 | `CAD_IMAGE_BASE_URL` | `AI_BASE_URL` |
| 图片模型 | `CAD_IMAGE_MODEL` | `AI_IMAGE_MODEL` / `IMAGE_MODEL` |
| 图片密钥 | `CAD_IMAGE_API_KEY` | `AI_IMAGE_API_KEY` / `CODEX2API_API_KEY` / `AI_API_KEY` |
| 图片像素 | `CAD_IMAGE_SIZE` | 默认 `1536x864` |
| Python | `CAD_LAB_PYTHON` | 用户目录 `.cad-visual/1.5.13/Scripts/python.exe`（Windows） |
| Codex JS 入口 | `CAD_LAB_CODEX_JS` | Windows 的 npm 全局安装；其他环境使用 PATH 中 codex |
| 页面端口 | `CAD_LAB_PORT` | 默认 `4186` |

可将 `.env.example` 复制为本目录 `.env.local`，只填写需要覆盖的项。不要把密钥提交 Git。启动后页面只显示地址、模型、是否已配置，不返回密钥。

原包 relay 要求 HTTPS、多参考 `image[]`、同步返回单张静态 PNG 的 `b64_json`。URL 回包、异步图片任务或不支持该像素的提供方会被原包拒绝。不会在适配失败后偷偷绕过 Skill。只配置成功不能证明服务协议已经验证。

图片 `doctor` 的 `credential_present=false` 是预期的密钥隔离，不代表宿主 relay 没有密钥。未验证通道/私审能力仍需明确阻断，不能编造通过证据。

## 目录与边界

```text
services/cad-skill-lab/
  config.mjs              配置映射、隔离 Codex 配置、路径与哈希检查
  rpc.mjs                 App Server JSON-RPC stdio 客户端
  lab.mjs                 任务、原版 Skill、会话恢复、问答与工具适配
  server.mjs              仅 127.0.0.1 的 HTTP 入口
  public/                 独立验证页面（不进入主站构建）
  vendor/                 Skill + 本地与上游 manifest
  test/                   无网络单元测试
  browser-smoke.mjs       离线浏览器测试（模拟 Codex，真实 Skill 初始化）
  live-smoke.mjs          显式开启的远程推理协议测试，不生图

.cad-skill-lab/            整体忽略，不提交、不作为公开目录
  codex-home/             隔离配置、凭据和 Codex 会话
  tasks/<uuid>/
    task.json             状态、网页消息与调用记录
    work/project/         原版 Skill 项目结构、输入与私审候选
    published/            原版预览检查后的固定副本
```

主站 `src/`、`server/`、Vite 配置、Java 后端、数据库迁移和部署文件没有修改。共享修改仅增加 npm 命令和运行数据的 Git 忽略规则。

不提供任意文件读取/任意 shell HTTP 接口。HTTP 校验 localhost Host、Origin、Fetch-Site 和写请求随机令牌；不启用 CORS。所有用户/模型文本通过 textContent 展示，不解释 HTML/Markdown 图片。只转发完整公开 assistant 消息和明确的进度、问题，不转发 reasoning、命令输出或原始图片工具结果。

## 状态与恢复

- 网页每 2 秒读取持久化状态；刷新不会停止任务，也不会重新生成。
- 一次只允许一个活动任务。
- `cad_lab_ask` 的问题在网页回答后，通过同一 RPC 请求返回同一 Codex 会话。问题与真实回答均保留。
- 服务重启将活动任务标记“中断待恢复”，不会自动启动；用户点击继续时 `thread/resume` 原会话。旧问题令牌作废，用户通过补充消息继续，先核对待查工单。
- 只有单次 RPC/脚本超时，没有前端整轮 30 分钟硬截止。
- 请求进行中需等待返回或单步超时后再停止。进程被系统强杀或网络异常时可能结果不明，必须人工核对服务商和工单，禁止自动重新调用。
- 旧版生图任务在点击继续时切换为本地执行模式，保留已有工单和调用记录。
- 本地文件可被机器用户手工改动，本工具不是审计防篡改产品。

## 验证

```powershell
# 桥接、安全边界与门禁单元测试；无模型调用
npm run test:skill-lab

# 浏览器闭环；模拟 Codex，不调用远程模型或生图
node services/cad-skill-lab/browser-smoke.mjs
# 默认使用已安装 Edge；可设 CAD_LAB_BROWSER=chrome

# 真实本机 Codex / 远程推理 / 动态工具问答；消耗少量推理额度，不生图
node services/cad-skill-lab/live-smoke.mjs --live

# 原主站构建回归
npm run build
```

本地执行模式和原 Skill 的离线回归：

```powershell
$env:PYTHONUTF8 = '1'
$env:PYTHONDONTWRITEBYTECODE = '1'
$python = "$env:USERPROFILE\.cad-visual\1.5.13\Scripts\python.exe"
& $python -X utf8 -B -m unittest discover -s services/cad-skill-lab/test -p test_local_relay.py -v
$tests = 'services/cad-skill-lab/vendor/cad-visual-consistency/tests'
& $python -X utf8 -B -m unittest discover -s $tests -p test_portable_relay.py -v
& $python -X utf8 -B -m unittest discover -s $tests -p test_furniture_pose.py -v
& $python -X utf8 -B -m unittest discover -s $tests -p test_room_guard.py -v
```

`PYTHONUTF8=1` 必须传到子进程；仅顶层 `-X utf8` 可能导致 Windows 子进程中文输出解码失败。

浏览器模拟测试及合成协议测试不构成真实户型识别、私审通道或生成质量验收。实际客户资料仍须逐项核实，首次真实生图必须单独测试；本 MVP 不宣称复现了 ChatGPT 的图片质量。
