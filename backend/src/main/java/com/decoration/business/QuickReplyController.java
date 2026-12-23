package com.decoration.business;

import com.decoration.shared.api.ApiResponse;
import com.decoration.shared.api.BusinessApiException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/business/quick-replies")
public class QuickReplyController {
    private static final List<String> DEFAULTS = List.of(
            "您好，已经收到您的咨询。", "该材料目前有现货。",
            "请提供房屋面积和所在地区。", "我们会根据您的预算进一步报价。");
    private final JdbcTemplate jdbc;

    public QuickReplyController(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public record QuickReplies(List<String> replies, int version) { }
    public record SaveQuickReplies(
            @NotNull @Size(max = 20) List<@NotBlank @Size(max = 500) String> replies,
            @NotNull @Min(0) Integer version) { }

    @GetMapping
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR', 'COMPANY_VIEWER')")
    public ApiResponse<QuickReplies> load(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(read(companyId(jwt)));
    }

    @PutMapping
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR')")
    @Transactional
    public ApiResponse<QuickReplies> save(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody SaveQuickReplies request) {
        var companyId = companyId(jwt);
        var replies = request.replies().stream().map(String::strip).toArray(String[]::new);
        if (Arrays.stream(replies).anyMatch(String::isBlank)) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_INPUT", "快捷回复不能只包含空白字符");
        }
        var changed = jdbc.update(connection -> {
            var statement = connection.prepareStatement(request.version() == 0
                    ? "insert into company_quick_replies(company_id, replies) values (?, ?) on conflict do nothing"
                    : "update company_quick_replies set replies = ?, version = version + 1, updated_at = now() where company_id = ? and version = ?");
            if (request.version() == 0) {
                statement.setObject(1, companyId);
                statement.setArray(2, connection.createArrayOf("text", replies));
            } else {
                statement.setArray(1, connection.createArrayOf("text", replies));
                statement.setObject(2, companyId);
                statement.setInt(3, request.version());
            }
            return statement;
        });
        if (changed == 0) throw new BusinessApiException(HttpStatus.CONFLICT, "VERSION_CONFLICT", "快捷回复已在其他窗口修改，请重新打开管理窗口后重试");
        return ApiResponse.success(read(companyId));
    }

    private QuickReplies read(UUID companyId) {
        var rows = jdbc.query("select replies, version from company_quick_replies where company_id = ?",
                (rs, index) -> {
                    var array = rs.getArray("replies");
                    try { return new QuickReplies(List.copyOf(Arrays.asList((String[]) array.getArray())), rs.getInt("version")); }
                    finally { array.free(); }
                }, companyId);
        return rows.isEmpty() ? new QuickReplies(DEFAULTS, 0) : rows.getFirst();
    }

    private static UUID companyId(Jwt jwt) {
        var value = jwt.getClaimAsString("companyId");
        if (value == null || value.isBlank()) value = jwt.getSubject();
        return UUID.fromString(value);
    }
}
