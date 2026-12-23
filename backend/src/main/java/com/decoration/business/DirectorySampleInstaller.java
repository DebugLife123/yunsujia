package com.decoration.business;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import java.util.List;
import java.util.UUID;
import static com.decoration.business.CertificationDtos.*;

/** Opt-in installation of fictional directory examples. Real submissions are always reviewed by an administrator. */
@Component
@ConditionalOnProperty(name = "app.directory.install-samples", havingValue = "true")
public class DirectorySampleInstaller implements ApplicationRunner {
    private record Studio(String name, String city, String services, String intro) {}
    private static final List<Studio> STUDIOS = List.of(
        new Studio("栖木定制设计所", "杭州", "原木全屋定制 · 收纳规划", "从玄关到餐厨梳理日常收纳，以浅橡木、细边框和自然光统一全屋柜体。"),
        new Studio("里巷更新工作室", "上海", "旧房改造 · 小户型优化", "聚焦紧凑户型，以开放式餐厨、可移动家具和局部采光改造提升居住效率。"),
        new Studio("庭序空间设计", "苏州", "当代中式 · 庭院住宅", "以木格栅引入庭院光影，在起居与茶室之间保留视线通廊和安静的过渡空间。"),
        new Studio("石间整屋设计", "深圳", "意式极简 · 厨居一体", "从厨房岛台出发，协调石材、玻璃与金属细节，梳理会客、烹饪和用餐动线。"),
        new Studio("和居适家设计社", "成都", "亲子住宅 · 适老空间", "关注不同年龄的使用尺度，以低位储物、圆角家具和连续照明改善家庭起居体验。"));
    private static final UUID DEMO_REVIEWER = UUID.fromString("fe5ab115-1220-4c48-8ec5-f000000000ff");
    private final JdbcTemplate jdbc;
    private final CertificationService certifications;
    public DirectorySampleInstaller(JdbcTemplate jdbc, CertificationService certifications) {
        this.jdbc = jdbc; this.certifications = certifications;
    }
    @Override @Transactional
    public void run(ApplicationArguments args) {
        for (int index = 0; index < STUDIOS.size(); index++) {
            Studio studio = STUDIOS.get(index);
            UUID id = UUID.fromString("fe5ab115-1220-4c48-8ec5-f0000000000" + index);
            int inserted = jdbc.update("""
                insert into auth_companies(id, name, created_at, is_demo, directory_sample)
                values (?, ?, now(), true, true) on conflict(id) do nothing
                """, id, studio.name());
            if (inserted == 0) continue;
            jdbc.update("""
                insert into company_profiles(company_id,id,name,city,services,intro,created_at,updated_at)
                values (?,?,?,?,?,?,now(),now())
                """, id, UUID.randomUUID(), studio.name(), studio.city(), studio.services(), studio.intro());
            var application = certifications.submit(id, new CertificationRequest(studio.name(), "演示档案", "无对外业务联系人",
                List.of(studio.city()), List.of(), null));
            certifications.decide(id, DEMO_REVIEWER, new CertificationDecision(CertificationStatus.APPROVED,
                "演示档案自动初始化，仅用于展示认证流程和 AI 宣传图", application.version()));
        }
    }
}
