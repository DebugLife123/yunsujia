# 代理运营系统移植记录

来源分支：

```text
http://192.168.6.78/wyxgroup/decoration.git
codex/project-updates-20261114
1cebd06 2026-12-28 feat: 完善 SaaS 省市代理、企业积分、订阅支付与收益结算
03a9684 2026-12-28 feat: 四端统一单账号登录，完善积分计价和 AI 消费管理
```

线上基线：

```text
main 分支，迁移编号至 V184
当前开发分支：feat/reseller-portal
```

## 原则

- 不合并内网分支，不覆盖线上主线。
- 以线上当前版本为基础，按模块移植代理运营代码。
- 分支旧 migration 不原样放入；新迁移从 V185 开始，先核对线上已有表和字段。
- 代理端作为第三个独立前端入口，共用现有 backend 和 PostgreSQL，通过 `/api` 访问。
- 保留线上现有用户、企业、支付、AI 工作台、设计师工作台、材料库和预算功能。
- 分支提交 03a9684 中的单账号单会话、AI 消耗统计与计价变更单独评估，不与代理财务系统绑同一次发布。

## 阶段

1. 基线与差异清单：完成线上 V184 表结构导出、分支模块/迁移映射。
2. 数据库增量：V185+ 新迁移，处理已有表增量、历史数据回填和回滚脚本。
3. 代理登录与基础工作台：独立代理入口、代理登录、角色隔离、初始化密码、企业总览。
4. 省市代理、区域、合同、退出、线索和管理端运营页面。
5. 收益、结算、提现、财务异常与对账。
6. 单账号单会话、AI 消耗与计价评估，按独立开关灰度。
7. 测试、灰度上线与回滚验证。

## 已实现

### 2026-12-29：代理登录接口

- 后端增加 `POST /api/v1/auth/reseller/login`，只允许 `RESELLER_ADMIN` 角色登录。
- 既有用户/管理员登录路径不受影响。
- 前端代理登录页改用独立代理登录接口。
- 本地通过前端类型检查、后端 Maven 打包。

### 2026-12-29：代理端独立构建与路由隔离

- 新增 `VITE_APP_SURFACE=reseller` 模式。
- 新增 `npm run build:reseller`，输出 `dist/reseller`，代理端 bundle 不再包含用户端页面。
- 新增 `portalLinks` 管理用户端/代理端登录跳转。
- 新增 `Dockerfile.reseller` 和本地 compose 的 `reseller-decoration` 服务（127.0.0.1:4277）。
- 代理端只开放 `/reseller/login`、`/reseller` 和 API 代理。
- 本地验证：`/` 自动进入代理登录页，用户端与代理端入口分离。
- 注意：`.env.reseller` 必须保存为无 BOM 的 UTF-8，否则 Vite 不会加载 `VITE_APP_SURFACE`。

### 2026-12-29：第一批 V185–V211 迁移

- 从分支 V84、V95–V119、V119_1 生成线上新编号迁移。
- 覆盖代理跟进、续费、强制改密、收益分成、收益政策、区域、结算、城市推荐、提现、企业积分、争议、服务范围、推荐关系、月目标、在线结算和结算凭证。
- 在本地临时 PostgreSQL 空库上按 V1–V211 顺序执行全部 111 个迁移，全部通过。
- 生产尚未执行，仍停留在 V184。

### 2026-12-29：第二批 V212–V221 迁移

- 移植线索、城市管理、合同、退出、订阅周期历史、订阅结算身份、结算批次、结算变更、省级运营、订单地区人工核验。
- 验收：在包含 V1–V211 的临时库上依次执行 V212–V221，全部通过。
- 分支 V130 本地钱包精度、V131 AI 消耗、V132 单账号单会话暂不移植。

### 2026-12-29：后端客户线索模块

- 新增 `ResellerLeadService`，对接 V212 的线索、线索事件和进度视图。
- 新增 `ResellerLeadController`，提供：
  - `GET /api/v1/saas/leads`
  - `POST /api/v1/saas/leads`
  - `GET /api/v1/saas/leads/{id}/history`
  - `POST /api/v1/saas/leads/{id}/events`
- 管理员和代理共用同一套接口，通过 JWT 角色和代理归属限制范围。
- 增加 `ResellerService.activeResellerId`，解析当前登录代理的有效代理档案。
- 后端 `mvn -DskipTests package` 已通过。

### 2026-12-29：收益核心与代理合同模块

- 移植 `SaasRevenueDtos`、`SaasRevenueService`、`SaasRegionCatalog`、`SaasSettlementDtos`。
- 收益服务提供：收益政策草稿/发布、代理区域分配与终止、地区核验、订单/充值收益计算、到账与退款记录、收益明细/概览、代理业绩月份、代理有效身份解析。
- 未接入接口的收益结算服务，`billStatus` 暂时在 `SaasRevenueService` 内保留同名实现，后续移植 `SaasSettlementService` 时再统一。
- 移植 `ResellerContractService`、`ResellerContractFiles`、`ResellerContractController`。
- 代理合同接口同时覆盖管理端和代理端，包含合同草稿、编辑、提交、退回、签署、作废、终止及附件上传下载。
- 后端 `mvn -DskipTests package` 已通过。

### 2026-12-29：生产代理核心上线

- 生产源码已切换到 `feat/reseller-portal` 提交 `593b714`。
- 生产数据库已执行 V185–V222，当前版本 `V222`。
- 生产镜像：
  - `yunsujia-next-api:593b714`
  - `yunsujia-next-web:593b714`（用户端和管理端）
  - `yunsujia-next-reseller:593b714`（代理端）
- 生产代理端地址已启用：`https://reseller.yunsujiahome.com/reseller/login`
- Caddy 已配置代理端反向代理并成功签发证书。
- 线上验证：
  - 用户端首页 200
  - 管理端登录页 200（Basic Auth 保护正常）
  - 代理端登录页 200
  - 代理端 API 健康检查 200
  - 生产管理员登录成功
  - 生产代理列表接口返回成功（当前 0 个代理）
  - 后端最近日志未发现 ERROR/Exception
- 生产数据库备份和 `.env` 备份保留在 `/opt/yunsujia-next/`。
- 订阅在线支付、AI 消耗和单账号单会话按用户要求暂停，不影响代理核心上线。

### 2026-12-29：生产代理核心线上回归

- 创建临时生产测试代理并验证：
  - 管理端创建代理成功
  - 代理独立登录成功
  - 代理门户 dashboard、level、companies/leads、contracts、revenue entries、revenue overview、withdrawals、renewal trends 均返回 200
- 管理端验证：
  - 管理员登录成功
  - 代理列表返回 200
  - 代理合同列表返回 200
  - 管理端结算页面 Basic Auth 下返回 200
- 用户端关键页面返回 200：首页、登录、AI 工作台、设计师工作台、订阅、材料库、支付结果。
- 生产测试代理的账号、会话、代理、区域和审计测试记录已清理，代理列表恢复为 0。
- 生产后端最近日志未发现 ERROR、Exception 或 Failed。

### 2026-12-29：生产数据库副本迁移演练

- 在生产服务器创建生产数据库临时副本，使用真实生产数据（当时 5 个账号、0 个代理、0 个 SaaS 订单）执行 V185–V222。
- 38 个迁移全部通过，临时库中成功生成 368 条省市地区数据。
- 演练前后生产数据库保持不变，临时测试库和临时容器均已清理。
- 生产备份文件保留在 `/opt/yunsujia-next/prod-copy-*.dump`，供正式上线前复核。
- 本轮验证了真实生产数据上的迁移兼容性；生产正式迁移仍未执行。

### 2026-12-29：代理核心系统暂停可选支付扩展

- 代理运营核心已经具备后端、前端、迁移和本地运行验证。
- 暂停订阅在线支付、AI 消耗和单账号单会话等可选扩展，不阻塞代理端核心上线准备。
- 新增 `docs/reseller-portal/deployment.md`，记录生产拓扑、备份、构建、compose、Caddy、发布顺序和回滚要求。
- 前端默认构建和代理端构建均通过。

### 2026-12-29：浏览器端到端冒烟

- 使用本地临时库 + 测试 backend + Vite preview 启动完整前后端。
- 代理登录后验证：
  - `/reseller`
  - `/reseller/contracts`
  - `/reseller/revenue`
  - `/reseller/exit`
  - `/reseller/city-management`
  - `/reseller/city-recommendations`
  - `/reseller/leads`
  - `/reseller/notifications`
  - `/reseller/profile`
- 管理端验证：
  - `/admin/resellers`
  - `/admin/resellers/leads`
  - `/admin/resellers/contracts`
  - `/admin/saas-settlements`
  - `/admin/saas-finance`
  - `/admin/saas-revenue-policy`
  - `/admin/saas-finance-checks`
  - `/admin/saas-finance-exceptions`
  - `/admin/resellers/operations`
  - `/admin/resellers/territory-reviews`
  - `/admin/saas-city-recommendations`
  - `/admin/resellers/exits`
  - `/admin/resellers/city-proposals`
- 浏览器页面均可打开，控制台未发现页面错误。
- 验证发现原 `/reseller/profile` 误用消费者个人中心接口，新增专用 `ResellerProfilePage`，改为只调用代理账号密码接口。
- 代理门户品牌由“简艺装”统一改为“云速佳”。
- 测试容器、临时数据库和预览服务已清理。

### 2026-12-29：企业积分充值运行验证

- 删除重复映射的临时 `CompanyCreditAccountController`，统一由完整 `CompanyCreditController` 提供接口。
- 在本地临时库启动 backend 后验证：
  - 企业管理员登录成功
  - `GET /api/v1/business/credits` 返回账户数据
  - `POST /api/v1/business/credits/orders` 成功创建企业充值订单
  - 企业充值订单返回 `companyId`、`companyName`
  - `GET /api/v1/business/credits/orders/{id}` 返回订单详情
  - `POST /api/v1/business/credits/orders/{id}/cancel` 成功取消订单
  - 企业积分账户查询能看到取消后的订单
- 同时记录了一次运行时发现并修复的重复 Controller 映射问题。
- 测试容器和临时数据库已清理。

### 2026-12-29：企业积分充值与支付适配

- 扩展线上 `CreditRechargeService`：
  - `Buyer` 企业买家上下文
  - 企业充值订单创建
  - 企业订单查询
  - 企业订单支付会话
  - 企业订单取消
  - 企业订单到账记入 `company_credit_accounts` / `company_credit_ledger`
- 扩展 `CreditPaymentGateway` 支持企业买家启动支付和查询/取消订单。
- 移植 `CompanyCreditController`，提供企业积分账户、充值下单、订单查询、支付、查单、取消和管理端企业积分查询接口。
- 后端 `mvn -DskipTests package` 通过。

### 2026-12-29：本地运行冒烟验证

- 使用本地临时 PostgreSQL：从线上 V1–V184 基线开始，顺序执行 V185–V222 全部迁移。
- 启动本仓库打包后的 backend（关闭 Flyway 自动迁移，避免重复执行），服务成功启动，`/api/v1/health` 返回 UP。
- 种植测试管理员后验证管理员登录成功。
- 通过管理端接口成功创建测试代理，并返回初始区域信息。
- 测试代理登录成功，门户接口返回 200：
  - `/api/v1/reseller/dashboard`
  - `/api/v1/reseller/level`
  - `/api/v1/saas/leads`
  - `/api/v1/reseller/contracts`
  - `/api/v1/reseller/revenue/entries`
  - `/api/v1/reseller/revenue/overview`
  - `/api/v1/reseller/revenue/withdrawals`
  - `/api/v1/reseller/revenue/settlement-bill`
  - `/api/v1/reseller/renewal-trends`
- 管理员重置代理密码后，代理登录返回 `passwordChangeRequired=true`；
- `PATCH /api/v1/auth/me/password/initial` 成功返回新会话。
- 测试容器和临时库已清理。

### 2026-12-29：企业积分账户查询接口

- 新增 `CompanyCreditAccountController`，提供：
  - `GET /api/v1/business/credits`
  - `GET /api/v1/admin/credits/companies/{id}`
- 新增迁移 `V222__add_company_extra_credit_cost.sql`，在线上平台设置表补充分企业算力成本字段。
- `CompanyCreditService` 适配线上 `ai_studio_admin_settings` 的生成成本字段。
- 本地临时库已验证 V222 执行成功。
- 企业积分充值、支付和扣费控制器仍待适配现有在线支付后再开放。

### 2026-12-29：企业积分基础服务

- 移植 `CreditAmount`、`GatewayCreditAuthentication`、`CompanyCreditService`。
- `CompanyCreditService` 对接 V201 企业积分账户和流水表，提供企业积分账户、充值记录、消费/退款等查询。
- `CompanyCreditController` 依赖的完整充值下单接口（`CreditRechargeService.createCompany`、`PaymentChannel.SANDBOX`、`Buyer`）尚未与线上积分支付服务完成适配，暂未启用控制器。
- `StandardGenerationCreditRecovery` 依赖的旧版个人积分预留查询接口尚未适配，暂不移植。
- 后端 `mvn -DskipTests package` 通过。

### 2026-12-29：订阅订单人工审核与收益接口

- 移植完整 `AdminSubscriptionOrderController`。
- `SaasSubscriptionService` 增加 `reviewManualOrder`，支持人工审核通过/驳回、将待审核订阅单转为 `ACTIVATED` / `REJECTED`、续期订阅和审计记录。
- 扩展 `SubscriptionOrder` 和 `AdminSubscriptionOrder` 字段，支持审核时间、审核意见、代理名称、代理编码、企业确认说明、可审核状态。
- 管理端订阅订单页面现在可以读取完整字段并显示审核入口。
- 后端 Maven 打包通过。

### 2026-12-29：管理端套餐与订阅订单页面

- 移植分支版 `AdminSaasPlansPage`、`AdminSubscriptionOrdersPage` 及样式。
- 管理端可查看和编辑 SaaS 套餐、查看订阅订单详情。
- 前端 `tsc` 和 `npm run build` 通过。
- 注：分支中的订阅订单人工审核/收益分配页面交互仍依赖尚未完整移植的订阅审核后端，下一步继续补齐。

### 2026-12-29：管理端财务异常与代理运营页面

- 移植 `AdminFinanceExceptionsPage`、`AdminSubscriptionRevenue`、`RechargeRevenuePanel`。
- 移植 `AdminResellerOperationsPage`、`AdminCityResellerRecommendationsPage`、`AdminTerritoryReviewPage` 及样式。
- 增加路由：
  - `/admin/saas-finance-exceptions`
  - `/admin/resellers/operations`
  - `/admin/resellers/territory-reviews`
  - `/admin/saas-city-recommendations`
- 管理端 SaaS 页签和侧栏增加财务异常、代理运营、区域审核、城市推荐。
- `services/credits.ts` 增加 `RechargeOrder` 类型。
- 前端 `tsc` / `npm run build` 通过。

### 2026-12-29：管理端结算与财务页面

- 移植 `AdminSaasSettlementsPage`、`AdminSaasFinanceOverviewPage`、`AdminSaasRevenuePolicyPage`、`AdminFinanceChecksPage` 及样式。
- 移植 `services/saasFinance.ts`。
- 增加路由：
  - `/admin/saas-settlements`
  - `/admin/saas-finance`
  - `/admin/saas-revenue-policy`
  - `/admin/saas-finance-checks`
- 管理端 SaaS 页签和侧栏增加代理结算、财务总览、收益政策、财务核对。
- 通知服务增加 `notificationReadUpdated` 事件，用于财务页面刷新。
- 前端 `tsc` / `npm run build` 通过。

### 2026-12-29：完整代理门户接口与续费代办

- 移植完整 `ResellerPortalController`，提供代理工作台、企业、跟进、续费、合同、退出、城市推荐、收益、结算、提现、通知等代理端接口。
- 给 `SaasSubscriptionService` 增加代理续费方法：
  - `resellerRenewals(userId, companyId)`
  - `createResellerRenewal(userId, companyId, request, requestId)`
- 增加续费相关 DTO：`RenewalPlan`、`PendingSubscriptionRequest`、`ResellerRenewals`、`ResellerRenewalRequest`。
- `SaasDtos.OrderStatus` 增加 `ACTIVATED`、`REJECTED` 以兼容分支订单状态。
- 代理续费申请使用 `MANUAL` 支付渠道，写入代确认说明和代理归属，重复提交按幂等键校验。
- 后端 `mvn -DskipTests package` 已通过。

### 2026-12-29：代理首次登录改密

- `AuthDtos.User` 增加 `passwordChangeRequired`，登录和当前用户查询返回该字段。
- `AuthService` 增加 `changeInitialPassword`：
  - 校验账号处于待改密状态
  - 禁止与临时密码相同
  - 更新密码并清除待改密标记
  - 撤销该账号旧会话并返回新会话
- 新增接口 `PATCH /api/v1/auth/me/password/initial`。
- 代理登录页检测 `passwordChangeRequired`，自动进入 `/reseller/initial-password`。
- 增加代理初始密码页面路由。
- 前端 `tsc` / `npm run build`、后端 `mvn -DskipTests package` 通过。

### 2026-12-30：微信支付 0.01 元订阅真实验证

- 演示账号在 `/subscription` 使用临时套餐 `微信支付验证 · ¥0.01` 完成真实微信支付。
- 生产验证通过：
  - 订单状态 `PAID`
  - 支付渠道 `WECHAT`
  - 支付凭证编号已记录
  - 订单金额 `1 分`
  - 个人积分流水增加 `1 积分`
  - 订阅变为 `pro_month`、`ACTIVE`
  - 订阅到期时间增加 1 个月
- 未发现微信支付回调错误。
- 验证完成后已从后端 `SaasSubscriptionOffer` 和前端订阅目录中移除临时套餐。
- 保留订阅页面的微信支付渠道选择、二维码展示和支付状态轮询；普通订阅和积分包仍可选择微信支付或支付宝。

### 2026-12-29：生产微信支付启用

- 生产后端已配置微信支付环境变量：
  - `CREDIT_WECHAT_APP_ID`
  - `CREDIT_WECHAT_MERCHANT_ID`
  - `CREDIT_WECHAT_MERCHANT_SERIAL`
  - `CREDIT_WECHAT_PUBLIC_KEY_ID`
  - `CREDIT_WECHAT_PRIVATE_KEY_PATH`
  - `CREDIT_WECHAT_PUBLIC_KEY_PATH`
  - `CREDIT_WECHAT_API_V3_KEY`
- 商户私钥和微信支付公钥挂载到生产 `/run/secrets/wechat_private_key` 与 `/run/secrets/wechat_public_key`，文件不进入 Git。
- 生产数据库支付配置未保存明文密钥；密钥通过后端环境变量和 `/run/secrets` 注入。
- 微信支付回调基础地址使用 `https://www.yunsujiahome.com`，回调路径为 `/api/v1/credits/payment-notify/wechat`。
- 生产验证：
  - 管理端支付设置接口显示 `wechat.enabled=true`、`wechat.available=true`
  - `private-key`、`public-key`、`api-v3-key` 均显示已配置
  - 测试个人账号 `GET /api/v1/credits/payment-channels` 返回 `["WECHAT","ALIPAY"]`
  - 创建 99 积分订单成功
  - `POST /api/v1/credits/recharge-orders/{id}/pay` 使用 `WECHAT` 成功生成微信支付二维码
- 未实际完成真实付款，因此微信支付回调入账需要后续用一笔真实小额订单做最终验证。
- 测试个人账号、测试订单和会话已清理；生产未保留测试数据。

### 2026-12-29：代理门户前端

- 移植 `ResellerPortalLayout`、`ResellerPage`、`ResellerRevenuePage`、`ResellerExitPage`、`ResellerInitialPasswordPage`、`ResellerPromotion`、`ResellerCompanyFollowUps`、`ResellerCompanyRenewals`、`ResellerCityRecommendationsPage`、`CityManagementPage`。
- 移植 `MonthlyPerformance`、`RenewalTrends`、`CityResellerRecommendationList`、`AuthPageLayout` 及相关服务和样式。
- 增加 `ApiRequestError`，在 API 失败时携带状态码和后端业务码。
- 代理端路由增加：
  - `/reseller/contracts`
  - `/reseller/revenue`
  - `/reseller/exit`
  - `/reseller/city-management`
  - `/reseller/city-recommendations`
  - `/reseller/leads`
  - `/reseller/notifications`
  - `/reseller/profile`
- 补充前端依赖 `write-excel-file`、`@noble/hashes`。
- 前端 `tsc`、`npm run build`、`npm run build:reseller` 通过。

### 2026-12-29：管理端代理管理新页面

- 移植 `AdminResellersPage`、`AdminResellerTerritory`、`AdminResellerSettlements`、`ServiceAssignments`、`PromotionPerformance`、`ProvinceAffiliationPreview`、`SettlementReceiptAction`、`SettlementDisputes`。
- 移植 `services/saasRevenue.ts`、`services/resellerAffiliation.ts` 及相关样式。
- 管理端 `/admin/resellers` 现在使用新代理管理页面，支持区域、合同入口、结算、转交代管、推广业绩和管理操作。
- 前端 `tsc` / `npm run build` 通过。

### 2026-12-29：管理端代理合同页面

- 移植 `ResellerContractsPage.tsx/.css` 和 `SaasRegionFields.tsx/.css`。
- 新增管理端路由 `/admin/resellers/contracts`，SaaS 页签和侧栏增加“代理合同”。
- 移植公开地区目录接口 `/api/v1/regions/provinces`（`SaasRegionController`）。
- 管理端合同页面可查看合同档案、草稿、提交、签署、附件和地区信息。
- 前端 `tsc` / `npm run build`、后端 `mvn -DskipTests package` 通过。

### 2026-12-29：管理端客户线索页面

- 移植 `SalesLeadsPage`、`SalesLeadsPage.css` 和 `resellerFollowUp.ts`。
- 新增管理端路由 `/admin/resellers/leads`。
- 管理端 SaaS 导航增加“客户线索”页签。
- 页面接入已移植的 `/api/v1/saas/leads` 接口，支持线索列表、筛选、新建、跟进、分配、释放和关联企业。
- 前端 `tsc` 和 `npm run build` 已通过。

### 2026-12-29：管理端财务与结算接口

- 移植 `SaasSettlementReceiptService`，支持结算凭证上传、下载和代理端凭据读取。
- 移植财务与结算控制器：
  - `AdminSaasSettlementController`
  - `AdminWithdrawalController`
  - `AdminSaasRevenuePolicyController`
  - `AdminSaasFinanceOverviewController`
  - `AdminRechargeRevenueController`
  - `AdminSaasSettlementReconciliationController`
  - `AdminFinanceExceptionsController`
  - `AdminSaasFinanceChecksController`
  - `SaasFinanceChecks`
- 接口覆盖结算工作区、账单生成/审核、付款登记、收款凭证、提现审核、收益政策、财务总览、充值异常、对账和结算批次检查。
- 后端 `mvn -DskipTests package` 已通过。

### 2026-12-29：完整 ResellerService、退出与城市推荐

- 用内网分支实现替换线上基础 `ResellerService`，并移植 `ResellerDtos`、`ResellerOperationsService`、`ResellerController`。
- 管理端代理能力覆盖：代理创建（带初始区域）、密码重置、列表、可分配企业、服务归属、转交代管、代理月目标、区域审核、合同/结算入口、业绩和续费趋势。
- 移植 `ResellerExitService`、`ResellerExitController`。
- 移植 `CityResellerRecommendationService`、`CityResellerRecommendationController`。
- 之前的临时 `ResellerTerritoryController` 已删除，区域接口由完整 `ResellerController` 统一提供。
- 后端 `mvn -DskipTests package` 已通过。

### 2026-12-29：收益结算服务

- 移植 `SaasSettlementService` 和 `SettlementChanges`。
- 结算能力包括：
  - 月度结算批次生成和恢复
  - 结算工作区与代理账单
  - 结算明细、汇总和财务报表
  - 提现申请与审核
  - 支付登记、账户变更、付款更正
  - 结算相关变更申请处理
  - 结算争议提交与处理
- 后端 `mvn -DskipTests package` 已通过。

### 2026-12-29：城市管理与区域审核模块

- 移植 `CityManagementService` 和 `CityManagementController`。
  - 代理端：城市管理看板、创建沟通、反馈。
  - 管理端：城市提案列表、审核。
- 移植 `ResellerTerritoryReviewService` 和新增 `ResellerTerritoryController`。
  - 区域待审核列表、冲突处理。
  - 代理区域查询、新增、终止、整体设置。
- 后端 `mvn -DskipTests package` 已通过。
