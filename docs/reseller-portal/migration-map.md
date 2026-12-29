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

## 待办

- 导出线上 V184 的 schema 与现有数据量。
- 逐个分支 migration 生成字段级差异。
- 生成 V185+ 增量文件及回滚 SQL。
