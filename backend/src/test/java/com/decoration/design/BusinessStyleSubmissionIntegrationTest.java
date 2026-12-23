package com.decoration.design;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import java.nio.file.*;
import java.sql.DriverManager;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
class BusinessStyleSubmissionIntegrationTest {
    static final String SCHEMA = "style_submit_test_" + UUID.randomUUID().toString().replace("-", "");
    static final String URL = System.getenv().getOrDefault("DATABASE_TEST_URL", "jdbc:postgresql://localhost:5432/decoration");
    static final String USER = System.getenv().getOrDefault("DATABASE_TEST_USERNAME", "decoration");
    static final String PASSWORD = System.getenv().getOrDefault("DATABASE_TEST_PASSWORD", "decoration");
    @TempDir static Path storage;
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", () -> URL + (URL.contains("?") ? "&" : "?") + "currentSchema=" + SCHEMA);
        r.add("spring.datasource.username", () -> USER); r.add("spring.datasource.password", () -> PASSWORD);
        r.add("spring.flyway.schemas", () -> SCHEMA); r.add("spring.flyway.default-schema", () -> SCHEMA);
        r.add("app.storage.local-dir", () -> storage.toString());
    }
    @AfterAll static void cleanup() throws Exception {
        try (var c = DriverManager.getConnection(URL, USER, PASSWORD); var s = c.createStatement()) { s.execute("drop schema if exists " + SCHEMA + " cascade"); }
    }
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper mapper;
    UUID company, owner, admin, quote;
    UUID personalOwner;
    @BeforeEach void setup() {
        jdbc.update("delete from inspiration_submissions");
        company = UUID.randomUUID(); owner = UUID.randomUUID(); admin = UUID.randomUUID(); quote = UUID.randomUUID();
        personalOwner = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id,name,created_at) values (?, '原企业名称', now())", company);
        jdbc.update("insert into company_profiles(company_id,id,name,created_at,updated_at) values (?,?,'最新企业名称',now(),now())", company, UUID.randomUUID());
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,company_id,role,created_at) values (?,?,'hash','企业','BUSINESS',?,'COMPANY_ADMIN',now())",owner,owner+"@example.test",company);
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,role,created_at) values (?,?,'hash','审核员','PERSONAL','PLATFORM_ADMIN',now())",admin,admin+"@example.test");
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,role,created_at) values (?,?,'hash','投稿用户','PERSONAL','PERSONAL_USER',now())",personalOwner,personalOwner+"@example.test");
        jdbc.update("insert into company_certifications(company_id,id,company_name,contact_name,contact_info,status,reviewed_by,reviewed_at,submitted_at,updated_at) values (?,?,'企业','联系人','电话','APPROVED',?,now(),now(),now())",company,UUID.randomUUID(),admin);
        jdbc.update("insert into material_quotes(id,company_id,name,specification,unit,price,category,region,valid_until,created_at,updated_at) values (?,?,'橡木地板','15mm','㎡',200,'地板','上海',current_date+30,now(),now())",quote,company);
    }
    org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor business(UUID companyId) {
        return jwt().jwt(t -> t.subject(owner.toString()).claim("companyId",companyId.toString())).authorities(new SimpleGrantedAuthority("ROLE_COMPANY_ADMIN"));
    }
    org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor reviewer() {
        return jwt().jwt(t -> t.subject(admin.toString()).claim("roles", List.of("PLATFORM_ADMIN"))).authorities(new SimpleGrantedAuthority("ROLE_PLATFORM_ADMIN"));
    }
    org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor personal() {
        return jwt().jwt(t -> t.subject(personalOwner.toString()).claim("roles", List.of("PERSONAL_USER"))).authorities(new SimpleGrantedAuthority("ROLE_PERSONAL_USER"));
    }
    MockMultipartFile image(String name, String type) { return new MockMultipartFile("images",name,type,new byte[]{1,2,3}); }
    org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder upload(UUID material) {
        return multipart("/api/v1/business/style-submissions").file(image("one.png","image/png")).file(image("two.png","image/png"))
                .param("title","暖木空间").param("style","modern").param("description","木色搭配").param("materialIds",material.toString());
    }
    com.fasterxml.jackson.databind.JsonNode create() throws Exception {
        return mapper.readTree(mvc.perform(upload(quote).with(business(company))).andExpect(status().isCreated()).andExpect(jsonPath("$.data.companyName").value("最新企业名称")).andExpect(jsonPath("$.data.submitterType").value("BUSINESS")).andReturn().getResponse().getContentAsString()).path("data");
    }
    void approve(String id) throws Exception {
        mvc.perform(put("/api/v1/admin/inspiration-submissions/"+id+"/review").with(reviewer()).contentType(MediaType.APPLICATION_JSON).content("{\"status\":\"APPROVED\",\"reviewNote\":\"通过\"}")).andExpect(status().isOk());
    }
    @Test void pendingImagesPrivateThenApprovalPublishesAllImagesWithoutPrivateFields() throws Exception {
        var item=create(); String id=item.path("id").asText(); String imageId=item.path("images").get(1).path("id").asText();
        mvc.perform(get("/api/v1/inspiration/submissions/public")).andExpect(jsonPath("$.data.length()").value(0));
        mvc.perform(get("/api/v1/inspiration/submissions/"+id+"/images/"+imageId)).andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/business/style-submissions/"+id+"/images/"+imageId).with(business(company))).andExpect(status().isOk());
        approve(id);
        mvc.perform(get("/api/v1/inspiration/submissions/public")).andExpect(jsonPath("$.data[0].images.length()").value(2)).andExpect(jsonPath("$.data[0].companyName").value("最新企业名称")).andExpect(jsonPath("$.data[0].ownerEmail").isEmpty()).andExpect(jsonPath("$.data[0].materials[0].name").value("橡木地板"));
        mvc.perform(get("/api/v1/inspiration/submissions/"+id+"/images/"+imageId)).andExpect(status().isOk());
        mvc.perform(get("/api/v1/admin/inspiration-submissions").with(reviewer())).andExpect(jsonPath("$.data[0].materials[0].name").value("橡木地板"));
    }
    @Test void approvedBusinessTemplateCanReceiveInquiryButPendingTemplateCannot() throws Exception {
        var item=create();
        String id=item.path("id").asText();
        mvc.perform(post("/api/v1/inquiries/style-submissions/" + id).with(personal())
                        .header("Idempotency-Key", "style-template-test-" + UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"contactName\":\"张三\",\"contactInfo\":\"13800000000\",\"message\":\"想了解方案落地和材料报价\"}"))
                .andExpect(status().isNotFound());
        approve(id);
        mvc.perform(post("/api/v1/inquiries/style-submissions/" + id).with(personal())
                        .header("Idempotency-Key", "style-template-test-" + UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"contactName\":\"张三\",\"contactInfo\":\"13800000000\",\"message\":\"想了解方案落地和材料报价\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.materialId").value(org.hamcrest.Matchers.nullValue()))
                .andExpect(jsonPath("$.data.materialName").value("风格模板：暖木空间"));
        mvc.perform(get("/api/v1/business/inquiries").with(business(company)))
                .andExpect(jsonPath("$.data[0].materialName").value("风格模板：暖木空间"))
                .andExpect(jsonPath("$.data[0].message").value("想了解方案落地和材料报价"));
    }
    @Test void inquirySubjectsRetainTemplateIdentityAndRespectVisibilityAndOwnership() throws Exception {
        var item = create();
        var id = item.path("id").asText();
        approve(id);
        var key = "subject-" + UUID.randomUUID();
        var created = mvc.perform(post("/api/v1/inquiries/style-submissions/" + id).with(personal())
                        .header("Idempotency-Key", key)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"contactName\":\"客户\",\"contactInfo\":\"13800000000\",\"message\":\"咨询模板\"}"))
                .andExpect(status().isCreated()).andReturn();
        var inquiryId = mapper.readTree(created.getResponse().getContentAsString()).path("data").path("id").asText();
        mvc.perform(post("/api/v1/inquiries/style-submissions/" + id).with(personal())
                        .header("Idempotency-Key", key).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"contactName\":\"客户\",\"contactInfo\":\"13800000000\",\"message\":\"咨询模板\"}"))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.data.id").value(inquiryId));
        var anotherId = create().path("id").asText();
        approve(anotherId);
        mvc.perform(post("/api/v1/inquiries/style-submissions/" + anotherId).with(personal())
                        .header("Idempotency-Key", key).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"contactName\":\"客户\",\"contactInfo\":\"13800000000\",\"message\":\"咨询模板\"}"))
                .andExpect(status().isConflict());
        assertEquals(UUID.fromString(id), jdbc.queryForObject("select style_submission_id from company_inquiries where id=?", UUID.class, UUID.fromString(inquiryId)));
        // A rename must retain the exact source rather than trying to match its old title.
        jdbc.update("update inspiration_submissions set title='新的模板名称' where id=?", UUID.fromString(id));
        for (var prefix : List.of("/api/v1/inquiries/", "/api/v1/business/inquiries/")) {
            mvc.perform(get(prefix + inquiryId + "/subject").with(prefix.contains("business") ? business(company) : personal()))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.available").value(true))
                    .andExpect(jsonPath("$.data.type").value("STYLE_TEMPLATE"))
                    .andExpect(jsonPath("$.data.id").value(id))
                    .andExpect(jsonPath("$.data.title").value("新的模板名称"))
                    .andExpect(jsonPath("$.data.images[0].id").value(item.path("images").get(0).path("id").asText()));
        }
        mvc.perform(get("/api/v1/business/inquiries/" + inquiryId + "/subject").with(business(UUID.randomUUID())))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/inquiries/" + inquiryId + "/subject")
                        .with(jwt().jwt(t -> t.subject(UUID.randomUUID().toString())).authorities(new SimpleGrantedAuthority("ROLE_PERSONAL_USER"))))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/inquiries/" + inquiryId + "/subject")).andExpect(status().isUnauthorized());
        jdbc.update("update inspiration_submissions set status='PENDING' where id=?", UUID.fromString(id));
        mvc.perform(get("/api/v1/inquiries/" + inquiryId + "/subject").with(personal()))
                .andExpect(jsonPath("$.data.available").value(false)).andExpect(jsonPath("$.data.images").isEmpty())
                .andExpect(jsonPath("$.data.description").isEmpty());
        jdbc.update("delete from inspiration_submissions where id=?", UUID.fromString(id));
        mvc.perform(get("/api/v1/inquiries/" + inquiryId + "/subject").with(personal()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.available").value(false))
                .andExpect(jsonPath("$.data.title").value("风格模板：暖木空间"));
    }

    @Test void materialSubjectsHideUnpublishedDataAndLegacyTemplatesAreNotGuessed() throws Exception {
        var created = mvc.perform(post("/api/v1/inquiries").with(personal())
                        .header("Idempotency-Key", "material-subject-" + UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"materialId\":\"" + quote + "\",\"contactName\":\"客户\",\"contactInfo\":\"电话\",\"message\":\"咨询材料\"}"))
                .andExpect(status().isCreated()).andReturn();
        var inquiryId = mapper.readTree(created.getResponse().getContentAsString()).path("data").path("id").asText();
        var path = "/api/v1/inquiries/" + inquiryId + "/subject";
        mvc.perform(get(path).with(personal())).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.type").value("MATERIAL"))
                .andExpect(jsonPath("$.data.available").value(true))
                .andExpect(jsonPath("$.data.specification").value("15mm"))
                .andExpect(jsonPath("$.data.price").value(200))
                .andExpect(jsonPath("$.data.companyName").value("最新企业名称"));
        jdbc.update("update material_quotes set admin_hidden=true where id=?", quote);
        mvc.perform(get(path).with(personal())).andExpect(jsonPath("$.data.available").value(false))
                .andExpect(jsonPath("$.data.price").isEmpty()).andExpect(jsonPath("$.data.images").isEmpty());
        jdbc.update("update material_quotes set admin_hidden=false, valid_until=current_date-1 where id=?", quote);
        mvc.perform(get(path).with(personal())).andExpect(jsonPath("$.data.available").value(false));
        jdbc.update("update material_quotes set valid_until=current_date+1 where id=?", quote);
        jdbc.update("update auth_users set account_status='DISABLED' where id=?", owner);
        mvc.perform(get(path).with(personal())).andExpect(jsonPath("$.data.available").value(false));
        jdbc.update("update auth_users set account_status='ACTIVE' where id=?", owner);
        jdbc.update("delete from material_quotes where id=?", quote);
        mvc.perform(get(path).with(personal())).andExpect(status().isOk()).andExpect(jsonPath("$.data.available").value(false));
        jdbc.update("update company_inquiries set material_name='风格模板：旧模板' where id=?", UUID.fromString(inquiryId));
        mvc.perform(get(path).with(personal())).andExpect(jsonPath("$.data.type").value("STYLE_TEMPLATE"))
                .andExpect(jsonPath("$.data.unavailableReason").value("历史咨询未关联原模板"));
    }

    @Test void materialMessagesPersistNotifyAndDeduplicateWithScopedDetails() throws Exception {
        var inquiryId = createMaterialInquiry();
        var uploaded = mvc.perform(multipart("/api/v1/business/assets")
                        .file(new MockMultipartFile("file", "oak.png", "image/png", image("oak.png", "image/png").getBytes()))
                        .with(business(company))).andExpect(status().isCreated()).andReturn();
        var imageId = UUID.fromString(mapper.readTree(uploaded.getResponse().getContentAsString()).path("data").path("id").asText());
        jdbc.update("insert into material_quote_images(company_id,quote_id,image_id,position) values (?,?,?,0)", company, quote, imageId);
        var sendPath = "/api/v1/business/inquiries/" + inquiryId + "/materials";
        var key = "share-material-" + UUID.randomUUID();
        var sent = mvc.perform(post(sendPath).with(business(company)).header("Idempotency-Key", key)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"materialId\":\"" + quote + "\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("CONTACTED"))
                .andExpect(jsonPath("$.data.events[2].eventType").value("MATERIAL"))
                .andExpect(jsonPath("$.data.events[2].materialId").value(quote.toString())).andReturn();
        var eventId = mapper.readTree(sent.getResponse().getContentAsString()).path("data").path("events").get(2).path("id").asLong();
        mvc.perform(post(sendPath).with(business(company)).header("Idempotency-Key", key)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"materialId\":\"" + quote + "\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.events.length()").value(3));
        assertEquals(1, jdbc.queryForObject("select count(*) from company_inquiry_events where inquiry_id=? and event_type='MATERIAL'", Integer.class, inquiryId));
        mvc.perform(get("/api/v1/inquiries/unread-count").with(personal())).andExpect(jsonPath("$.data.unreadCount").value(1));
        mvc.perform(get("/api/v1/notifications").with(personal())).andExpect(jsonPath("$.data[0].title").value("企业向你推荐了材料"));
        var detailPath = "/api/v1/inquiries/" + inquiryId + "/events/" + eventId + "/subject";
        mvc.perform(get(detailPath).with(personal())).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.title").value("橡木地板"))
                .andExpect(jsonPath("$.data.price").value(200))
                .andExpect(jsonPath("$.data.images[0].id").value(imageId.toString()));
        mvc.perform(get("/api/v1/business/inquiries/" + inquiryId + "/events/" + eventId + "/subject").with(business(UUID.randomUUID())))
                .andExpect(status().isNotFound());
        mvc.perform(get(detailPath).with(jwt().jwt(t -> t.subject(UUID.randomUUID().toString())).authorities(new SimpleGrantedAuthority("ROLE_PERSONAL_USER"))))
                .andExpect(status().isNotFound());
        var anotherInquiry = createMaterialInquiry();
        mvc.perform(get("/api/v1/inquiries/" + anotherInquiry + "/events/" + eventId + "/subject").with(personal()))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/inquiries/" + inquiryId + "/events/1/subject").with(personal())).andExpect(status().isNotFound());
        jdbc.update("update material_quotes set review_status='PENDING' where id=?", quote);
        mvc.perform(get(detailPath).with(personal())).andExpect(jsonPath("$.data.available").value(false))
                .andExpect(jsonPath("$.data.price").isEmpty()).andExpect(jsonPath("$.data.images").isEmpty());
        mvc.perform(get("/api/v1/business/assets/public/materials/" + quote + "/images/" + imageId).with(personal())).andExpect(status().isNotFound());
        jdbc.update("delete from material_quotes where id=?", quote);
        mvc.perform(get(detailPath).with(personal())).andExpect(jsonPath("$.data.title").value("橡木地板"))
                .andExpect(jsonPath("$.data.available").value(false));
    }

    @Test void materialSelectionAndSendingEnforceOwnershipReviewAndOpenConversation() throws Exception {
        var inquiryId = createMaterialInquiry();
        var options = "/api/v1/business/inquiries/material-options";
        mvc.perform(get(options).with(business(company))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1)).andExpect(jsonPath("$.data[0].id").value(quote.toString()));
        mvc.perform(get(options).param("query", "15mm").with(business(company))).andExpect(jsonPath("$.data.length()").value(1));
        mvc.perform(get(options).param("query", "%").with(business(company))).andExpect(jsonPath("$.data").isEmpty());
        mvc.perform(get(options).with(business(UUID.randomUUID()))).andExpect(jsonPath("$.data").isEmpty());
        mvc.perform(get(options).with(personal())).andExpect(status().isForbidden());
        var sendPath = "/api/v1/business/inquiries/" + inquiryId + "/materials";
        mvc.perform(post(sendPath).with(business(UUID.randomUUID())).header("Idempotency-Key", "other-company-key")
                .contentType(MediaType.APPLICATION_JSON).content("{\"materialId\":\"" + quote + "\"}")).andExpect(status().isNotFound());
        mvc.perform(post(sendPath).with(jwt().jwt(t -> t.subject(owner.toString()).claim("companyId",company.toString()))
                        .authorities(new SimpleGrantedAuthority("ROLE_COMPANY_VIEWER"))).header("Idempotency-Key", "viewer-key-123")
                .contentType(MediaType.APPLICATION_JSON).content("{\"materialId\":\"" + quote + "\"}")).andExpect(status().isForbidden());
        mvc.perform(post(sendPath).with(business(company)).header("Idempotency-Key", "foreign-material-key")
                .contentType(MediaType.APPLICATION_JSON).content("{\"materialId\":\"" + UUID.randomUUID() + "\"}")).andExpect(status().isNotFound());
        for (var update : List.of("review_status='PENDING'", "review_status='REJECTED'", "review_status='APPROVED',admin_hidden=true", "admin_hidden=false,valid_until=current_date-1")) {
            jdbc.update("update material_quotes set " + update + " where id=?",quote);
            mvc.perform(get(options).with(business(company))).andExpect(jsonPath("$.data").isEmpty());
            mvc.perform(post(sendPath).with(business(company)).header("Idempotency-Key", "unavailable-" + UUID.randomUUID())
                    .contentType(MediaType.APPLICATION_JSON).content("{\"materialId\":\"" + quote + "\"}")).andExpect(status().isNotFound());
        }
        jdbc.update("update material_quotes set valid_until=current_date+30 where id=?",quote);
        jdbc.update("update company_inquiries set status='CLOSED' where id=?", inquiryId);
        mvc.perform(post(sendPath).with(business(company)).header("Idempotency-Key", "closed-conversation")
                .contentType(MediaType.APPLICATION_JSON).content("{\"materialId\":\"" + quote + "\"}")).andExpect(status().isNotFound());
        assertEquals(0, jdbc.queryForObject("select count(*) from company_inquiry_events where inquiry_id=? and event_type='MATERIAL'", Integer.class, inquiryId));
    }

    @Test void templateMessagesKeepSourceIdentityAndRespectPublicationState() throws Exception {
        var item = create();
        var templateId = item.path("id").asText();
        var templateUuid = UUID.fromString(templateId);
        var inquiryId = createMaterialInquiry();
        var options = "/api/v1/business/inquiries/showcase-options";
        mvc.perform(get(options).param("type", "STYLE_TEMPLATE").with(business(company)))
                .andExpect(jsonPath("$.data").isEmpty());
        approve(templateId);
        mvc.perform(get(options).param("type", "STYLE_TEMPLATE").param("query", "暖木").with(business(company)))
                .andExpect(jsonPath("$.data[0].id").value(templateId))
                .andExpect(jsonPath("$.data[0].images[0].id").value(item.path("images").get(0).path("id").asText()));
        mvc.perform(get(options).param("type", "STYLE_TEMPLATE").param("query", "%").with(business(company)))
                .andExpect(jsonPath("$.data").isEmpty());
        var sendPath = "/api/v1/business/inquiries/" + inquiryId + "/showcases";
        var body = "{\"type\":\"STYLE_TEMPLATE\",\"subjectId\":\"" + templateId + "\"}";
        var sent = mvc.perform(post(sendPath).with(business(company)).header("Idempotency-Key", "template-message-key")
                .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("CONTACTED"))
                .andExpect(jsonPath("$.data.events[2].eventType").value("STYLE_TEMPLATE"))
                .andExpect(jsonPath("$.data.events[2].subjectId").value(templateId)).andReturn();
        mvc.perform(post(sendPath).with(business(company)).header("Idempotency-Key", "template-message-key")
                .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.events.length()").value(3));
        mvc.perform(post(sendPath).with(business(company)).header("Idempotency-Key", "template-message-key")
                .contentType(MediaType.APPLICATION_JSON).content(body.replace("STYLE_TEMPLATE", "CASE")))
                .andExpect(status().isConflict());
        mvc.perform(get("/api/v1/inquiries/unread-count").with(personal())).andExpect(jsonPath("$.data.unreadCount").value(1));
        mvc.perform(get("/api/v1/notifications").with(personal()))
                .andExpect(jsonPath("$.data[0].title").value("企业向你推荐了风格模板"));
        var eventId = mapper.readTree(sent.getResponse().getContentAsString()).path("data").path("events").get(2).path("id").asLong();
        var detail = "/api/v1/inquiries/" + inquiryId + "/events/" + eventId + "/subject";
        jdbc.update("update inspiration_submissions set title='改名后的模板' where id=?", templateUuid);
        mvc.perform(get(detail).with(personal())).andExpect(jsonPath("$.data.title").value("改名后的模板"))
                .andExpect(jsonPath("$.data.type").value("STYLE_TEMPLATE"));
        mvc.perform(get("/api/v1/business/inquiries/" + inquiryId + "/events/" + eventId + "/subject").with(business(company)))
                .andExpect(jsonPath("$.data.companyName").value("最新企业名称"));
        mvc.perform(get("/api/v1/business/inquiries/" + inquiryId + "/events/" + eventId + "/subject").with(business(UUID.randomUUID())))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/inquiries/" + createMaterialInquiry() + "/events/" + eventId + "/subject").with(personal()))
                .andExpect(status().isNotFound());
        for (var state : List.of("DRAFT", "PENDING", "REJECTED")) {
            jdbc.update("update inspiration_submissions set status=? where id=?",state,templateUuid);
            mvc.perform(get(options).param("type", "STYLE_TEMPLATE").with(business(company))).andExpect(jsonPath("$.data").isEmpty());
            mvc.perform(post(sendPath).with(business(company)).header("Idempotency-Key", "hidden-template-" + state)
                    .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNotFound());
            mvc.perform(get(detail).with(personal())).andExpect(jsonPath("$.data.available").value(false))
                    .andExpect(jsonPath("$.data.images").isEmpty()).andExpect(jsonPath("$.data.description").isEmpty());
        }
        jdbc.update("delete from inspiration_submissions where id=?",templateUuid);
        mvc.perform(get(detail).with(personal())).andExpect(jsonPath("$.data.title").value("暖木空间"))
                .andExpect(jsonPath("$.data.available").value(false));
        assertEquals(1, jdbc.queryForObject("select count(*) from company_inquiry_events where inquiry_id=? and event_type='STYLE_TEMPLATE'",Integer.class,inquiryId));
    }

    @Test void caseMessagesExposeOnlyPublishedImagesAndRetainDeletedTitle() throws Exception {
        var caseId = UUID.randomUUID();
        jdbc.update("insert into business_cases(id,company_id,title,style,area,budget,created_at,updated_at) values (?,?,'原木之家','modern',95,125000,now(),now())",caseId,company);
        var upload = mvc.perform(multipart("/api/v1/business/assets").file(new MockMultipartFile("file","case.png","image/png",new byte[]{1,2,3})).with(business(company)))
                .andExpect(status().isCreated()).andReturn();
        var imageId = UUID.fromString(mapper.readTree(upload.getResponse().getContentAsString()).path("data").path("id").asText());
        jdbc.update("insert into business_case_files(company_id,case_id,file_id,position) values (?,?,?,0)",company,caseId,imageId);
        var inquiryId = createMaterialInquiry();
        var options = "/api/v1/business/inquiries/showcase-options";
        var sendPath = "/api/v1/business/inquiries/" + inquiryId + "/showcases";
        var body = "{\"type\":\"CASE\",\"subjectId\":\"" + caseId + "\"}";
        mvc.perform(get(options).param("type", "CASE").with(business(company))).andExpect(jsonPath("$.data").isEmpty());
        mvc.perform(post(sendPath).with(business(company)).header("Idempotency-Key", "draft-case-key")
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNotFound());
        jdbc.update("update business_cases set status='published' where id=?",caseId);
        mvc.perform(get(options).param("type", "CASE").param("query", "原木").with(business(company)))
                .andExpect(jsonPath("$.data[0].id").value(caseId.toString())).andExpect(jsonPath("$.data[0].budget").value(125000));
        var sent = mvc.perform(post(sendPath).with(business(company)).header("Idempotency-Key", "published-case-key")
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.events[2].eventType").value("CASE")).andReturn();
        var eventId = mapper.readTree(sent.getResponse().getContentAsString()).path("data").path("events").get(2).path("id").asLong();
        var detail = "/api/v1/inquiries/" + inquiryId + "/events/" + eventId + "/subject";
        var imagePath = "/api/v1/business/assets/public/cases/" + caseId + "/images/" + imageId;
        mvc.perform(get(detail).with(personal())).andExpect(jsonPath("$.data.images[0].path").value(imagePath))
                .andExpect(jsonPath("$.data.area").value(95)).andExpect(jsonPath("$.data.budget").value(125000));
        mvc.perform(get(imagePath).with(personal())).andExpect(status().isOk());
        mvc.perform(get(imagePath).with(business(company))).andExpect(status().isOk());
        mvc.perform(get("/api/v1/notifications").with(personal())).andExpect(jsonPath("$.data[0].title").value("企业向你推荐了案例"));
        jdbc.update("update business_cases set status='draft' where id=?",caseId);
        mvc.perform(get(detail).with(personal())).andExpect(jsonPath("$.data.available").value(false))
                .andExpect(jsonPath("$.data.images").isEmpty()).andExpect(jsonPath("$.data.budget").isEmpty());
        mvc.perform(get(imagePath).with(personal())).andExpect(status().isNotFound());
        jdbc.update("delete from business_cases where id=?",caseId);
        mvc.perform(get(detail).with(personal())).andExpect(jsonPath("$.data.title").value("原木之家"))
                .andExpect(jsonPath("$.data.available").value(false));
    }

    @Test void showcaseSendingEnforcesAccountRolesCompanyOwnershipAndClosedState() throws Exception {
        var templateId = create().path("id").asText(); approve(templateId);
        var inquiryId = createMaterialInquiry();
        var options = "/api/v1/business/inquiries/showcase-options";
        var path = "/api/v1/business/inquiries/" + inquiryId + "/showcases";
        var body = "{\"type\":\"STYLE_TEMPLATE\",\"subjectId\":\"" + templateId + "\"}";
        mvc.perform(get(options).param("type", "STYLE_TEMPLATE").with(personal())).andExpect(status().isForbidden());
        mvc.perform(get(options).param("type", "STYLE_TEMPLATE").with(business(UUID.randomUUID())))
                .andExpect(jsonPath("$.data").isEmpty());
        mvc.perform(post(path).with(business(UUID.randomUUID())).header("Idempotency-Key", "foreign-company-key")
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNotFound());
        mvc.perform(post(path).with(jwt().jwt(t -> t.subject(owner.toString()).claim("companyId",company.toString()))
                        .authorities(new SimpleGrantedAuthority("ROLE_COMPANY_VIEWER"))).header("Idempotency-Key", "viewer-showcase-key")
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isForbidden());
        mvc.perform(post(path).with(business(company)).header("Idempotency-Key", "wrong-kind-showcase")
                .contentType(MediaType.APPLICATION_JSON).content(body.replace("STYLE_TEMPLATE", "MATERIAL"))).andExpect(status().isBadRequest());
        jdbc.update("update auth_users set account_status='DISABLED' where id=?",owner);
        mvc.perform(get(options).param("type", "STYLE_TEMPLATE").with(business(company))).andExpect(jsonPath("$.data").isEmpty());
        mvc.perform(post(path).with(business(company)).header("Idempotency-Key", "disabled-showcase-key")
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNotFound());
        jdbc.update("update auth_users set account_status='ACTIVE' where id=?",owner);
        jdbc.update("update company_certifications set status='REJECTED' where company_id=?",company);
        mvc.perform(post(path).with(business(company)).header("Idempotency-Key", "uncertified-showcase")
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNotFound());
        jdbc.update("update company_certifications set status='APPROVED' where company_id=?",company);
        jdbc.update("update company_inquiries set status='CLOSED' where id=?",inquiryId);
        mvc.perform(post(path).with(business(company)).header("Idempotency-Key", "closed-showcase-key")
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNotFound());
    }

    private UUID createMaterialInquiry() throws Exception {
        var result = mvc.perform(post("/api/v1/inquiries").with(personal()).header("Idempotency-Key", "material-chat-" + UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"materialId\":\"" + quote + "\",\"contactName\":\"客户\",\"contactInfo\":\"电话\",\"message\":\"咨询材料\"}"))
                .andExpect(status().isCreated()).andReturn();
        return UUID.fromString(mapper.readTree(result.getResponse().getContentAsString()).path("data").path("id").asText());
    }

    @Test void personalDraftCanBeSavedWithdrawnAndResubmittedButNeverListedForReviewUntilPending() throws Exception {
        var draft = mvc.perform(multipart("/api/v1/inspiration/submissions").param("title", "个人方案").param("style", "modern").param("status", "DRAFT").with(personal()))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.data.status").value("DRAFT")).andReturn();
        var id = mapper.readTree(draft.getResponse().getContentAsString()).path("data").path("id").asText();
        mvc.perform(get("/api/v1/inspiration/submissions/public")).andExpect(jsonPath("$.data.length()").value(0));
        mvc.perform(get("/api/v1/admin/inspiration-submissions").with(reviewer())).andExpect(jsonPath("$.data.length()").value(0));
        mvc.perform(multipart("/api/v1/inspiration/submissions/" + id + "/save").param("title", "个人方案").param("style", "modern").with(personal()))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.message").value("提交审核前请至少上传一张方案图片"));
        mvc.perform(multipart("/api/v1/inspiration/submissions/" + id + "/save").file(image("plan.png", "image/png")).param("title", "个人方案").param("style", "modern").param("status", "DRAFT").with(personal()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("DRAFT")).andExpect(jsonPath("$.data.images.length()").value(1));
        mvc.perform(multipart("/api/v1/inspiration/submissions/" + id + "/save").param("title", "个人方案").param("style", "modern").param("status", "PENDING").with(personal()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("PENDING"));
        mvc.perform(post("/api/v1/inspiration/submissions/" + id + "/withdraw").with(personal())).andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("DRAFT"));
        mvc.perform(get("/api/v1/admin/inspiration-submissions").with(reviewer())).andExpect(jsonPath("$.data.length()").value(0));
        mvc.perform(multipart("/api/v1/inspiration/submissions/" + id + "/save").param("title", "个人方案").param("style", "modern").param("status", "PENDING").with(personal()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("PENDING"));
        mvc.perform(get("/api/v1/notifications").with(reviewer())).andExpect(status().isOk()).andExpect(jsonPath("$.data[0].title").value("有新的灵感投稿待审核"));
        approve(id);
        mvc.perform(get("/api/v1/notifications").with(personal())).andExpect(status().isOk()).andExpect(jsonPath("$.data[0].title").value("装修方案已通过审核"));
    }
    @Test void certificationAndMaterialOwnershipAreEnforced() throws Exception {
        mvc.perform(upload(UUID.randomUUID()).with(business(company))).andExpect(status().isBadRequest());
        jdbc.update("delete from company_certifications where company_id = ?",company);
        mvc.perform(upload(quote).with(business(company))).andExpect(status().isConflict());
        assertEquals(0,jdbc.queryForObject("select count(*) from inspiration_submissions",Integer.class));
    }
    @Test void anotherCompanyCannotReadEditOrDeleteSubmission() throws Exception {
        var item=create();String id=item.path("id").asText();var other=business(UUID.randomUUID());
        mvc.perform(get("/api/v1/business/style-submissions").with(other)).andExpect(jsonPath("$.data").isEmpty());
        mvc.perform(get("/api/v1/business/style-submissions/"+id+"/images/"+item.path("images").get(0).path("id").asText()).with(other)).andExpect(status().isNotFound());
        mvc.perform(delete("/api/v1/business/style-submissions/"+id).with(other)).andExpect(status().isNotFound());
        mvc.perform(put("/api/v1/business/style-submissions/"+id).with(other).contentType(MediaType.APPLICATION_JSON).content("{\"title\":\"x\",\"style\":\"modern\",\"description\":\"\",\"materialIds\":[]}")).andExpect(status().isConflict());
        assertEquals(1,jdbc.queryForObject("select count(*) from inspiration_submissions",Integer.class));
    }
    @Test void editingRependsAndConfirmedDeleteRemovesFilesAndLinks() throws Exception {
        var item=create(); String id=item.path("id").asText();approve(id);
        mvc.perform(put("/api/v1/business/style-submissions/"+id).with(business(company)).contentType(MediaType.APPLICATION_JSON).content("{\"title\":\"修改后\",\"style\":\"modern\",\"description\":\"新说明\",\"materialIds\":[]}")).andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("PENDING")).andExpect(jsonPath("$.data.materials").isEmpty());
        mvc.perform(get("/api/v1/inspiration/submissions/public")).andExpect(jsonPath("$.data").isEmpty());
        var keys=jdbc.queryForList("select object_key from inspiration_submission_images where submission_id = ?",String.class,UUID.fromString(id));
        mvc.perform(delete("/api/v1/business/style-submissions/"+id).with(business(company))).andExpect(status().isOk());
        for(var key:keys) assertFalse(Files.exists(storage.resolve(key)));
        assertEquals(0,jdbc.queryForObject("select count(*) from inspiration_submission_images",Integer.class));
    }
    @Test void publicContentDisappearsWhenCertificationOrAccountUnavailable() throws Exception {
        var item=create();String id=item.path("id").asText();approve(id);
        jdbc.update("update auth_users set account_status='DISABLED' where id=?",owner);
        mvc.perform(get("/api/v1/inspiration/submissions/public")).andExpect(jsonPath("$.data").isEmpty());
        jdbc.update("update auth_users set account_status='ACTIVE' where id=?",owner);
        jdbc.update("delete from company_certifications where company_id=?",company);
        mvc.perform(get("/api/v1/inspiration/submissions/public")).andExpect(jsonPath("$.data").isEmpty());
        mvc.perform(get("/api/v1/inspiration/submissions/"+id+"/images/"+item.path("images").get(0).path("id").asText())).andExpect(status().isNotFound());
    }
    @Test void rolesAndMissingCompanyIdentityAreRejected() throws Exception {
        mvc.perform(get("/api/v1/business/style-submissions")).andExpect(status().isUnauthorized());
        mvc.perform(upload(quote).with(reviewer())).andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/business/style-submissions").with(jwt().authorities(new SimpleGrantedAuthority("ROLE_COMPANY_ADMIN")))).andExpect(status().isForbidden());
    }
    @Test void partialUploadFailureRollsBackDatabaseAndFiles() throws Exception {
        long before; try(var files=Files.walk(storage)) { before=files.filter(Files::isRegularFile).count(); }
        mvc.perform(multipart("/api/v1/business/style-submissions").file(image("ok.png","image/png")).file(image("bad.exe","application/octet-stream")).param("title","测试").param("style","modern").with(business(company))).andExpect(status().isUnsupportedMediaType());
        assertEquals(0,jdbc.queryForObject("select count(*) from inspiration_submissions",Integer.class));
        try(var files=Files.walk(storage)) { assertEquals(before,files.filter(Files::isRegularFile).count()); }
    }
}
