update ai_studio_admin_settings settings
set templates_json = (
    select jsonb_agg(
        case
            when template.item->>'name' = '客厅去杂焕新'
                and template.item->>'prompt' = '保留原客厅的门窗、地面与沙发位置，清除散落杂物，增加封闭收纳和阅读灯，以相同视角呈现改造后的空间。'
            then jsonb_set(
                template.item,
                '{prompt}',
                to_jsonb('严格基于参考图进行局部翻新，不要重新生成另一间客厅。保持原图机位、朝向、透视、画幅及墙体、门窗、地面不变，禁止镜像或调换左右。沙发、茶几等原有主要家具保持画面位置、朝向、尺寸比例和相对距离不变。只清理散落杂物；仅在原电视柜位置改为简洁的封闭式收纳，在沙发旁不挡通道的位置增加一盏落地阅读灯。除这些明确修改外，其余内容保持原图。'::text),
                false
            )
            else template.item
        end
        order by template.ordinality
    )
    from jsonb_array_elements(settings.templates_json) with ordinality as template(item, ordinality)
), updated_at = now()
where settings.id = 1
    and exists (
        select 1
        from jsonb_array_elements(settings.templates_json) as template(item)
        where template.item->>'name' = '客厅去杂焕新'
            and template.item->>'prompt' = '保留原客厅的门窗、地面与沙发位置，清除散落杂物，增加封闭收纳和阅读灯，以相同视角呈现改造后的空间。'
    );
