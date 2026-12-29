update saas_revenue_policies
set province_only_rate = 10,
    province_with_city_rate = 10,
    city_rate = 38,
    decision_status = 'CONFIRMED',
    decision_note = '甲方确认的基础规则：省级10%、市级38%；仅有市级代理时总部62%；无匹配代理时归总部。加盟费另行线下结算，退款与算力值口径继续确认。',
    updated_at = statement_timestamp()
where version = 1 and status = 'ACTIVE';

alter table saas_revenue_policies
    add constraint saas_revenue_active_policy_confirmed_check
        check (status <> 'ACTIVE' or decision_status = 'CONFIRMED');

alter table saas_order_revenue_shares
    drop constraint saas_order_revenue_shares_rates_check,
    alter column province drop not null,
    alter column city drop not null,
    alter column province_reseller_id drop not null,
    add constraint saas_order_revenue_shares_rates_check check (
        province_rate between 0 and 100 and city_rate between 0 and 100
        and province_rate + city_rate <= 100
        and headquarters_share_cents >= 0
        and ((province_reseller_id is null and province_rate = 0 and province_share_cents = 0)
            or province_reseller_id is not null)
        and ((city_reseller_id is null and city_rate = 0 and city_share_cents = 0)
            or city_reseller_id is not null)
    );
