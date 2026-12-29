package com.decoration.saas;

import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static com.decoration.saas.ResellerContractService.*;

@Service
public class ResellerContractFiles {
    public enum Kind { STAMPED, LICENSE, AUTHORIZATION, SUPPLEMENT }
    private static final Map<String,String> TYPES = Map.of("pdf","application/pdf","png","image/png","jpg","image/jpeg","jpeg","image/jpeg");
    private final JdbcTemplate db;
    private final AdminAuditLogService audit;
    private final Path root;
    private final long max;

    public ResellerContractFiles(JdbcTemplate db, AdminAuditLogService audit,
            @Value("${app.storage.local-dir:./var/uploads}") String directory,
            @Value("${app.storage.max-file-size-bytes:15728640}") long max) {
        this.db=db;
        this.audit=audit;
        this.root=Path.of(directory).toAbsolutePath().normalize().resolve("reseller-contracts");
        this.max=max;
    }

    @Transactional
    public UUID upload(UUID actor, UUID contract, Kind kind, int revision, MultipartFile file) {
        String name=file.getOriginalFilename();
        if (file.isEmpty() || name==null || name.length()>255 || name.contains("/") || name.contains("\\")
                || name.chars().anyMatch(Character::isISOControl)) throw invalid("请核对附件名称和文件内容");
        if (file.getSize()>max) throw new BusinessApiException(HttpStatus.PAYLOAD_TOO_LARGE,"FILE_TOO_LARGE","附件超过上传限制");
        String type=TYPES.get(name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT));
        if (type==null || name.lastIndexOf('.')<1) throw invalid("附件仅支持 PDF、PNG 或 JPG");
        var status=db.queryForList("select state from saas_reseller_contracts where id=? and revision=? for update",
                String.class,contract,revision);
        if (status.isEmpty() || status.getFirst().equals("VOID")) throw stale();
        var id=UUID.randomUUID();
        var target=root.resolve(id.toString());
        try (var input=file.getInputStream()) {
            var header=input.readNBytes(8);
            var prefix=switch(type) {
                case "application/pdf" -> new byte[]{37,80,68,70,45};
                case "image/png" -> new byte[]{-119,80,78,71,13,10,26,10};
                default -> new byte[]{-1,-40,-1};
            };
            if (header.length<8 || !java.util.Arrays.equals(prefix,java.util.Arrays.copyOf(header,prefix.length)))
                throw invalid("文件内容和扩展名不一致");
            Files.createDirectories(root);
            try (var out=Files.newOutputStream(target,StandardOpenOption.CREATE_NEW)) {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override public void afterCompletion(int result) {
                        if (result!=STATUS_ROLLED_BACK) return;
                        try { Files.deleteIfExists(target); }
                        catch (IOException ex) { org.slf4j.LoggerFactory.getLogger(ResellerContractFiles.class)
                                .warn("未能清理回滚的合同附件 {}",id,ex); }
                    }
                });
                out.write(header);
                input.transferTo(out);
            }
        } catch (IOException ex) {
            throw new BusinessApiException(HttpStatus.INTERNAL_SERVER_ERROR,"FILE_STORAGE_ERROR","合同附件保存失败");
        }
        db.update("""
                insert into saas_contract_files(id,contract_id,kind,version,name,media_type,uploaded_by)
                select ?,?,?,coalesce(max(version),0)+1,?,?,? from saas_contract_files where contract_id=? and kind=?
                """,id,contract,kind.name(),name,type,actor,contract,kind.name());
        db.update("update saas_reseller_contracts set revision=revision+1,updated_at=statement_timestamp() where id=?",contract);
        audit.record(actor,"RESELLER_CONTRACT_FILE","CONTRACT",contract,"添加附件 " + kind + " " + id);
        return id;
    }

    public ResponseEntity<Resource> download(UUID id, UUID owner) {
        var data=db.query("""
                select f.name,f.media_type from saas_contract_files f join saas_reseller_contracts c on c.id=f.contract_id
                where f.id=? and (cast(? as uuid) is null or (c.reseller_id=? and c.state='SIGNED'))
                """,(rs,n)->new FileInfo(rs.getString(1),rs.getString(2)),id,owner,owner)
                .stream().findFirst().orElseThrow(ResellerContractService::missing);
        var path=root.resolve(id.toString());
        if (!Files.isRegularFile(path,java.nio.file.LinkOption.NOFOLLOW_LINKS)) throw missing();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header(HttpHeaders.CONTENT_DISPOSITION,ContentDisposition.attachment()
                        .filename(data.name(),StandardCharsets.UTF_8).build().toString())
                .contentType(MediaType.parseMediaType(data.type())).body(new FileSystemResource(path));
    }
    private record FileInfo(String name,String type) {}
}
