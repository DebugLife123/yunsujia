# AI 对话创作台第一批集成

基线：远程 main `5bc7d19beaa67e099ecd0abd4639aede3a79aa9b`。来源：`ai对话创作台` 的 `36b0991dded04d02cdf54a34acb612fe96ba208c`。本次按功能移植，不整体合并来源分支。

## 交付范围

- 保留主分支顶部导航，在 AI创作 中按“AI对话创作台、设计工作台、空间设计画布”排列。
- `/ai-studio`、会话及结果详情、`/ai-studio/library` 创作记录；结果保存为主分支“我的项目”的版本。
- `/admin/ai-studio` 配置图片模型、文本模型、白名单、独立密钥、模板、生成价格和次数限制。
- Java 持久会话、对话请求、异步生成任务、幂等提交、重试版本、任务租约、失败退款及删除会话退款。
- 保留 main 的钱包和部分结算实现。数据库金额仍以百分之一积分记账，页面和错误提示以实际积分显示。
- HTTP 下的 UUID 与确定性项目 ID 兼容；轮询等待会话保存；上传文件签名校验。

不包含第二、三批的账号/套餐重构、认证、支付、材料审核、企业沟通等改动。画布、CAD、工作台及概念汇报使用 main 的现有实现。

## 数据库迁移

V154 及之前的文件和校验和保持原样。

| 来源迁移 | 新迁移 | 内容 |
|---|---|---|
| V58 | V155 | 会话 |
| V59 | V156 | 管理配置及图片资源 |
| V60 | V157 | 可用模型 |
| V61 | V158 | 对话配置 |
| V62、V63 | V159、V160 | 模板 |
| V64 | V161 | 异步任务 |
| V68、V69 | V162、V163 | 积分关联与单次价格 |
| V71 | V164 | 次数与并发限制 |
| V78 | V165 | 模板参考图 |
| 本次适配 | V166 | 独立对话密钥；未设置时兼容共用密钥 |

默认价格为 100 个最小单位，即每次任务 1 积分；每天 20 次，同时最多 2 个排队或执行任务。每日上限 0 表示不限制。每个任务包含用户本次选择的所有图片，重试计入次数。失败退还本次预占积分。

## 配置与部署

`APP_AI_STUDIO_ENABLED=true` 启用会话和任务。`APP_AI_STUDIO_ENCRYPTION_KEY` 必须使用专用随机密钥并保存在服务端环境配置中，不能使用开发默认值。修改加密密钥前需重新配置模型密钥。

模型地址应包含服务商要求的 `/v1` 前缀。沿用线上 main 的模型与密钥配置；线上文本、生图密钥不同，因此分别 AES-GCM 加密存储，不回传到浏览器。模板和结果图片使用不可预测的资源 URL，浏览器可直接读取；会话和任务接口验证所属用户，管理接口仅管理员可调用。

部署使用当前 4176 Compose 项目、数据库卷和上传卷。先备份数据库、上传数据、环境配置和旧镜像信息；先更新后端、验证迁移及健康，再更新前端。4175 不参与此次部署。

回滚需先停止新任务、将该模块仍预占的积分结算退款，再恢复旧应用镜像。新增兼容表保留；不得删除历史迁移或执行 Flyway repair。不能把应用回退描述为数据库回退。

## 验证

- 32 项 Java 测试：对话创作台控制器/生成协议、主分支钱包、项目和任务；通过。
- 15 项前端测试：概念汇报及 HTTP 下确定性 ID 与 SHA-256 一致性；通过。
- 对线上只读导出的表结构及 Flyway 历史副本执行迁移，V154 → V166；通过。
- 浏览器连接真实 Java 后端与独立 PostgreSQL、受控 HTTP 模型服务：对话、生成、刷新恢复、保存项目、管理员改价和手机布局；通过，无脚本错误或 AI 接口失败。
- 既有画布的新建、刷新恢复和普通 HTTP 兼容；通过。

运行后端测试时使用独立数据库：

```powershell
$env:DATABASE_TEST_URL='jdbc:postgresql://127.0.0.1:55439/decoration'
mvn -f backend/pom.xml '-Dtest=AiStudioControllerTest,AiStudioGenerationServiceTest,PersonalCreditServiceIntegrationTest,ProjectDataControllerTest,TaskDataControllerTest' test
node --experimental-strip-types --test src/features/conceptReport/document.test.mjs src/features/aiStudio/studioSourceId.test.mjs
```

本地 `.env` 可能指定其他开发后端，生产构建及浏览器验收应明确使用同源 API。浏览器及发布回执存放在本地 `test-output/studio-*`；该目录不纳入版本控制，不包含在发布归档中。
