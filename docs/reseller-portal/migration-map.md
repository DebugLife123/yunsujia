# 迁移对照与编号策略

线上已有 V1–V184。分支 V95–V132 的 migration 不直接复制。

## 冲突段

| 版本 | 线上 | 分支 | 处理 |
| --- | --- | --- | --- |
| V120 | add_budget_unit_and_nature | saas_sales_leads | 分支文件重编号 |
| V121 | create_budget_model | reseller_city_management | 分支文件重编号 |
| V122 | 无 | reseller_contracts | 分支文件重编号 |
| V123 | replace_material_quote_natural_key_index | reseller_exits | 分支文件重编号 |
| V124 | create_package_products | subscription_renewal_history | 分支文件重编号 |
| V125 | separate_measures_from_management_fee | subscription_checkout_identity | 分支文件重编号 |
| V126 | scale_measures_reference_bands | add_settlement_runs | 分支文件重编号 |
| V127 | add_inquiry_replies_and_timeline | settlement_changes | 分支文件重编号 |
| V128 | create_saas_subscription_model | province_operations | 分支文件重编号 |
| V129 | create_saas_usage_ledger | verified_order_regions | 分支文件重编号 |
| V130 | create_reseller_company_relationship | local_wallet_hundredths | 分支文件重编号 |
| V131 | enable_reseller_accounts | ai_consumption | 分支文件重编号 |
| V132 | create_saas_orders | single_login_session | 分支文件重编号 |

分支 V95–V119 在线上没有同编号文件，但涉及线上已存在的表（`saas_orders`、`reseller_partners`、`auth_users`、`credit_recharge_orders` 等），也必须按字段差异改写后使用新编号。

## 目标规则

- 所有待移植迁移统一从 `V185__` 开始。
- 线上已有表只允许新增列、索引、约束和数据回填。
- 先建表/加列，再做数据回填，最后加约束/索引。
- 每个迁移必须有回滚说明，先在副本库验证。
- 不把分支 V132 的 single_login_session 直接作为代理基础迁移；单账号单会话单独评估。

## 模块顺序

1. 基础：代理关系、区域、跟进、目标。
2. 运营：合同、退出、线索、城市代理推荐。
3. 财务：收益政策、收益快照、结算、提现、财务核对。
4. 跨端：单账号单会话、AI 消耗计价（独立开关）。

## 已落地的第一批 V185–V211

| 新迁移 | 参考分支迁移 | 内容 |
| --- | --- | --- |
| V185 | V84 | 补线上缺失的人工 SaaS 订单审核字段/渠道约束 |
| V186 | V95 | 代理企业跟进 |
| V187 | V96 | 代理订阅续费字段 |
| V188 | V97 | 首次登录强制改密字段 |
| V189 | V98 | 收益分成基础表、到账/退款、结算付款 |
| V190 | V99 | 版本化收益政策 |
| V191 | V100 | 确认基础收益规则 |
| V192 | V101 | 会员地区快照、代理区域 |
| V193 | V102 | 代理结算单与收款账户 |
| V194 | V103 | 城市代理推荐 |
| V195 | V104 | 城市代理注册时省份归属 |
| V196 | V105 | 省市地区目录及编码同步 |
| V197 | V106 | 个人充值收益分成 |
| V198 | V107 | 待支付充值订单归属快照 |
| V199 | V108 | 企业认证费调整 |
| V200 | V109 | 代理提现 |
| V201 | V110 | 企业积分账户与流水 |
| V202 | V111 | 结算争议 |
| V203 | V112 | 企业线上充值渠道 |
| V204 | V113 | 代理服务范围与转接记录 |
| V205 | V114 | 充值收益核对视图 |
| V206 | V115 | 企业推荐关系与推广码 |
| V207 | V116 | 代理月度目标 |
| V208 | V117 | SaaS 在线结算字段 |
| V209 | V118 | SaaS 升级订单字段 |
| V210 | V119 | 结算凭证文件字段 |
| V211 | V119_1 | 结算凭证匿名标识 |

验证方式：在本地临时 PostgreSQL 创建空库，按顺序执行线上 V1–V184 的 84 个迁移文件，再执行 V185–V211 的 27 个迁移文件，结果全部通过（`ALL_MIGRATIONS_OK`）。生产尚未执行这些迁移。

## 第二批 V212–V221

| 新迁移 | 参考分支迁移 | 内容 |
| --- | --- | --- |
| V212 | V120 | 代理客户线索与线索事件 |
| V213 | V121 | 代理城市管理与省市协同 |
| V214 | V122 | 代理合同 |
| V215 | V123 | 代理退出与交接快照 |
| V216 | V124 | 订阅周期历史 |
| V217 | V125 | 订阅结算商户单号与幂等键扩展 |
| V218 | V126 | 结算批次与批次明细 |
| V219 | V127 | 结算变更申请 |
| V220 | V128 | 省级运营与代管关系 |
| V221 | V129 | 订单地区人工核验 |

暂不移植的迁移：

- 分支 V130 `local_wallet_hundredths`：带本地钱包守卫，线上已经使用新钱包/订阅模型，不适用。
- 分支 V131 `ai_consumption`：属于 AI 消耗计价模块，单独放到后续阶段评估。
- 分支 V132 `single_login_session`：影响全站登录会话，单独开放开关和测试。

验证：在已执行 V1–V211 的临时库上按顺序执行 V212–V221，全部通过（`NEW_MIGRATIONS_3_OK`）。

## 待办

- 生成回滚脚本。
- 将后端代理模块和这些表对接，并补充迁移集成测试。
- 第二阶段模块：代理跟进、续费、线索、合同、退出、结算批次/变更、省级运营。
