update credit_recharge_orders o
set province_reseller_snapshot = (
        select territory.reseller_id
        from reseller_territories territory
        where territory.city is null
            and territory.province_code = saas_province_code(o.registered_province_snapshot)
            and territory.effective_from <= (o.created_at at time zone 'Asia/Shanghai')::date
            and (territory.effective_until is null
                or territory.effective_until >= (o.created_at at time zone 'Asia/Shanghai')::date)
        limit 1
    ),
    city_reseller_snapshot = (
        select territory.reseller_id
        from reseller_territories territory
        where territory.city is not null
            and territory.province_code = saas_province_code(o.registered_province_snapshot)
            and territory.city_code = saas_city_code(
                saas_province_code(o.registered_province_snapshot), o.registered_city_snapshot)
            and territory.effective_from <= (o.created_at at time zone 'Asia/Shanghai')::date
            and (territory.effective_until is null
                or territory.effective_until >= (o.created_at at time zone 'Asia/Shanghai')::date)
        limit 1
    )
where o.status = 'PENDING_PAYMENT'
    and o.registered_province_snapshot is not null
    and o.province_reseller_snapshot is null
    and o.city_reseller_snapshot is null;
