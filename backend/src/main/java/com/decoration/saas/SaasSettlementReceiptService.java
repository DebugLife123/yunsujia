package com.decoration.saas;

import com.decoration.shared.api.BusinessApiException;
import com.decoration.business.AdminAuditLogService;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.http.ResponseEntity;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import java.nio.charset.StandardCharsets;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Instant;
import java.time.YearMonth;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

@Service
public class SaasSettlementReceiptService {
    private static final Map<String, String> TYPES = Map.of(".pdf", "application/pdf", ".jpg", "image/jpeg", ".jpeg", "image/jpeg", ".png", "image/png");
    private final JdbcTemplate jdbc;
    private final AdminAuditLogService audit;
    private final Path root;
    private final long maxBytes;

    public record ReceiptInfo(String fileName, String mediaType, Instant uploadedAt) { }
    public record StoredReceipt(Resource resource, String fileName, String mediaType) { }

    public SaasSettlementReceiptService(JdbcTemplate jdbc, AdminAuditLogService audit, @Value("${app.storage.local-dir:./var/uploads}") String storageDir,
                                        @Value("${app.storage.max-file-size-bytes:15728640}") long maxBytes) {
        this.audit = audit; this.jdbc = jdbc; this.root = Path.of(storageDir).toAbsolutePath().normalize(); this.maxBytes = maxBytes;
    }

    @Transactional
    public ReceiptInfo upload(UUID actor, UUID resellerId, YearMonth month, String reference, MultipartFile file) {
        if (file == null || file.isEmpty()) throw invalid("请选择银行回单文件");
        if (file.getSize() > maxBytes) throw new BusinessApiException(HttpStatus.PAYLOAD_TOO_LARGE, "FILE_TOO_LARGE", "银行回单不能超过 15 MB");
        var payment = payment(resellerId, month, reference);
        if (payment.objectKey() != null) throw new BusinessApiException(HttpStatus.CONFLICT, "RECEIPT_EXISTS", "该笔汇款已上传回单，请刷新后查看");
        var name = file.getOriginalFilename();
        if (name == null || name.length() > 255 || name.chars().anyMatch(Character::isISOControl)) throw invalid("请使用有效的回单文件名");
        var original = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
        var type = mediaType(original, file.getContentType());
        var key = "settlement-receipts/" + UUID.randomUUID();
        var target = root.resolve(key).normalize();
        if (!target.startsWith(root)) throw invalid("文件路径无效");
        try {
            Files.createDirectories(target.getParent());
            try (InputStream input = file.getInputStream()) {
                var header = input.readNBytes(8);
                if (!signature(type, header)) throw invalid("文件内容与声明格式不匹配");
                try (var output = Files.newOutputStream(target, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
                    TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                        @Override public void afterCompletion(int status) {
                            if (status == STATUS_ROLLED_BACK) {
                                try { Files.deleteIfExists(target); }
                                catch (IOException e) { org.slf4j.LoggerFactory.getLogger(SaasSettlementReceiptService.class)
                                        .warn("回单回滚清理失败 {}", payment.id(), e); }
                            }
                        }
                    });
                    output.write(header); input.transferTo(output);
                }
            }
            var uploadedAt = Instant.now();
            int updated = jdbc.update("""
                    update saas_reseller_settlement_payments set receipt_object_key = ?, receipt_file_name = ?,
                        receipt_media_type = ?, receipt_uploaded_at = ? where receipt_id = ? and receipt_object_key is null
                    """, key, original, type, java.sql.Timestamp.from(uploadedAt), payment.id());
            if (updated != 1) throw new BusinessApiException(HttpStatus.CONFLICT, "RECEIPT_EXISTS", "该笔汇款已有回单");
            audit.record(actor, "SAAS_SETTLEMENT_RECEIPT_UPLOAD", "RESELLER", resellerId, month + " 电子回单 " + payment.id());
            return new ReceiptInfo(original, type, uploadedAt);
        } catch (IOException error) {
            throw new BusinessApiException(HttpStatus.INTERNAL_SERVER_ERROR, "FILE_STORAGE_ERROR", "银行回单保存失败");
        }
    }

    public StoredReceipt download(UUID resellerId, YearMonth month, String reference) {
        return stored(payment(resellerId, month, reference));
    }

    public StoredReceipt ownReceipt(UUID resellerId, YearMonth month, UUID receiptId) {
        return stored(lookup(resellerId, month, receiptId, null));
    }

    public static ResponseEntity<Resource> attachment(StoredReceipt stored, boolean portal) {
        var fileName = portal ? "银行回单" + stored.fileName().substring(stored.fileName().lastIndexOf('.')) : stored.fileName();
        return ResponseEntity.ok().contentType(MediaType.parseMediaType(stored.mediaType()))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(fileName, StandardCharsets.UTF_8).build().toString())
                .header(HttpHeaders.CACHE_CONTROL, "private, no-store").body(stored.resource());
    }

    private StoredReceipt stored(PaymentRow payment) {
        if (payment.objectKey() == null) throw new BusinessApiException(HttpStatus.NOT_FOUND, "RECEIPT_NOT_FOUND", "该笔汇款尚未上传电子回单");
        var path = root.resolve(payment.objectKey()).normalize();
        if (!path.startsWith(root) || !Files.isRegularFile(path)) throw new BusinessApiException(HttpStatus.NOT_FOUND, "RECEIPT_NOT_FOUND", "电子回单文件不存在");
        return new StoredReceipt(new FileSystemResource(path), payment.fileName(), payment.mediaType());
    }

    private PaymentRow payment(UUID resellerId, YearMonth month, String reference) {
        var value = reference == null ? "" : reference.strip();
        if (value.isBlank()) throw invalid("流水号不能为空");
        return lookup(resellerId, month, null, value);
    }

    private PaymentRow lookup(UUID resellerId, YearMonth month, UUID receiptId, String reference) {
        return jdbc.query("""
                select receipt_id, receipt_object_key, receipt_file_name, receipt_media_type from saas_reseller_settlement_payments
                where reseller_id = ? and period_start = ? and bill_id is not null and (reference = ? or receipt_id = ?)
                """, (rs, row) -> new PaymentRow(rs.getObject("receipt_id", UUID.class), rs.getString("receipt_object_key"),
                rs.getString("receipt_file_name"), rs.getString("receipt_media_type")), resellerId, month.atDay(1), reference, receiptId)
                .stream().findFirst().orElseThrow(() -> new BusinessApiException(HttpStatus.NOT_FOUND, "PAYMENT_NOT_FOUND", "找不到对应的银行汇款记录"));
    }

    private static String mediaType(String name, String declared) {
        var lower = name.toLowerCase(Locale.ROOT); var dot = lower.lastIndexOf('.'); var type = dot < 0 ? null : TYPES.get(lower.substring(dot));
        if (type == null || (declared != null && !declared.isBlank() && !MediaType.APPLICATION_OCTET_STREAM_VALUE.equals(declared) && !type.equalsIgnoreCase(declared))) throw invalid("仅支持 PDF、JPG、PNG 银行回单");
        return type;
    }

    private static boolean signature(String type, byte[] h) {
        if ("application/pdf".equals(type)) return h.length >= 4 && h[0] == '%' && h[1] == 'P' && h[2] == 'D' && h[3] == 'F';
        if ("image/png".equals(type)) return h.length >= 8 && (h[0] & 255) == 0x89 && h[1] == 0x50 && h[2] == 0x4e && h[3] == 0x47;
        return h.length >= 3 && (h[0] & 255) == 0xff && (h[1] & 255) == 0xd8 && (h[2] & 255) == 0xff;
    }

    private static BusinessApiException invalid(String message) { return new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_RECEIPT", message); }
    private record PaymentRow(UUID id, String objectKey, String fileName, String mediaType) { }
}
