# 本地项目记录与确定性辅助脚本

需要 Python 3.10 或以上，脚本仅用标准库。不安装依赖，不联网，不解析 CAD，不调用图像 API。没有 Python 时可按模板人工维护；不能声称脚本已运行。

## 命令

在安装包解压目录运行（macOS 用 `python3`，Windows 通常用 `py -3`，以实际可用版本为准）：

```sh
python3 cad-visual-consistency/scripts/project_tool.py init ./project-demo --name "项目名称"
python3 cad-visual-consistency/scripts/project_tool.py snapshot ./project-demo
python3 cad-visual-consistency/scripts/project_tool.py check ./project-demo
python3 cad-visual-consistency/scripts/project_tool.py handoff ./project-demo
```

也可把脚本位置替换为已安装 Skill 下的 `scripts/project_tool.py`。`init` 拒绝已有非空项目，避免覆盖资料。初始化不是通过验收；空项目的 `check` 应返回阻断。

- `inputs/`：客户源资料只读工作副本；不得为适应 AI 改写。
- `references/`：已确认参考图、style brief、主参考副本等。
- `outputs/birdseye/`、`outputs/rooms/`、`outputs/panoramas/`：版本化结果。
- `evidence/`：真实查看/对照/授权/复检证据。
- `state/`：项目、QA、对象登记表、来源快照、变更记录。
- `handoff/`：唯一命名交接记录，未通过也可如实输出阻断清单。

## 记录约定

`state/project.json` 保存 `cad_revision`、`reference_revision`、实际能力、授权、阶段门、需求、输出和阻断。能力为 `unknown/verified/blocked`；门为 `pending/pass/fail/unverifiable/needs_review/not_required`。只在无对应需求时将 rooms/panoramas 门记 `not_required`。

`requested_outputs.rooms`、`panoramas` 是每一张请求图的唯一目标 ID 数组（同一房间多机位使用不同 ID）；鸟瞰为请求张数。输出 `kind` 为 `birdseye/room/panorama`，记录 `id`、`target`、`file`、实际 `sha256`、`status`、`evidence`、`input_paths` 和 `depends_on_outputs`；`based_on` 包含来源 `snapshot_id`、CAD/参考版本，房间/全景另需 `birdseye_id` 并在依赖数组中引用。

`state/qa.json` 保存每条检查的 ID、阶段、图 ID、来源文件、对象 ID、位置、严重性、结果、修复状态、修前/修后证据、检查人/日期/备注。维度 `dimension` 为 `structure/style/pixel/panorama`；用 `output_sha256` 和 `snapshot_id` 绑定实际输出和来源版本。每图分别有结构、风格、像素检查；全景另有查看器检查。历史失败不删除，修复关闭时用 `recheck_id` 引用同对象/维度且当前有效的通过复检。不得只把失败状态改“关闭”冒充已修好。

`state/assets.csv` 记录对象/材料 ID、房间、名称/造型、数量、尺寸、位置、朝向、材料色号/纹理、文件/来源及批准凭据。CSV 不代替 style brief：后者必须放入 `references/` 纳入快照。

证据/来源路径必须是项目内安全的 POSIX 风格相对路径，如 `evidence/BE-001-check.md`；不能用绝对路径、`..`、反斜线或符号链接。页码和位置放说明字段，不把页码拼到路径。Windows 终端项目路径可以用正常 Windows 格式，但 JSON/CSV 内部路径统一 `/`。

## 快照、检查、退出码

`snapshot` 对 `inputs/`、`references/`、对象登记表和版本号做 SHA256 身份追踪；文件增加/删除/修改或版本变化都会保守使所有下游与相关门 `needs_review`，不自动批准。相同快照不重置已有状态。每次源资料变化后先运行，再人工评估和复检。

`check` 验证文件/哈希/路径、记录覆盖、依赖、显式设置的限额和阻断；读取实际 PNG/JPEG 宽高，新项目默认原生尺寸，普通视角记录原生宽高，只有客户指定画幅或像素时按约定验收，全景 2:1；明确要求 4K 时分别执行 3840×2160、4096×2048。不支持格式或截断/基本结构异常阻断。它检查 PNG chunk/CRC 和 JPEG marker framing，**不是完整像素解码**；仍需实际图像查看能力。

- 退出码 `0`：命令成功；若为 check，仅表示记录形式就绪。
- 退出码 `1`：格式、路径或文件错误。
- 退出码 `2`：check 记录结构可读但尚有阻断。

即使 `records_ready_for_human_review=true`，也没有验证证据内容、授权的真实含义、客户风格或几何准确性。脚本不执行业务自动化，不发起收费请求，也不自动限制另一个工具的实际调用；按项目已确认的资料、服务和模型执行，真实记录调用与重试；未约定费用时不填写金额，也不当作免费。

## 中断后的续做

先读现有 `state/project.json`、`state/qa.json`、变更记录及最新交接文件，**不重复 init**。核对真实文件哈希与来源快照；有变更先失效重检。核对调用台账，对“结果待查”先查状态/产物/费用，不盲目重复收费。只从最早未通过、资料齐备且仍在授权范围内的门继续，中断不算通过。

房间/全景输出的 `dependency_hashes` 以对象形式锁定每个上游输出 ID 对应的 SHA256；必须与上游记录和实际文件相符。鸟瞰被替换或修复，即使保留同 ID，下游旧依赖也不得继续通过；复检后再更新依赖哈希，不自动追随。
