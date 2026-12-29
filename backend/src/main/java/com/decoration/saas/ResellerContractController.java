package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.UUID;
import static com.decoration.saas.ResellerContractService.*;

@RestController
@RequestMapping("/api/v1")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class ResellerContractController {
    private final ResellerContractService contracts;
    private final SaasRevenueService revenue;
    private final ResellerContractFiles files;
    private static final String ADMIN="/admin/resellers/contracts";
    private static final String PORTAL="/reseller/contracts";

    public ResellerContractController(ResellerContractService contracts, SaasRevenueService revenue, ResellerContractFiles files) {
        this.contracts=contracts;
        this.revenue=revenue;
        this.files=files;
    }

    @GetMapping(ADMIN)
    public ApiResponse<Archive> list() {
        return ApiResponse.success(contracts.archive(null));
    }

    @GetMapping(PORTAL)
    @PreAuthorize("hasRole('RESELLER_ADMIN')")
    public ApiResponse<Archive> own(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(contracts.archive(revenue.activeResellerId(actor(jwt))));
    }

    @PostMapping(ADMIN)
    public ApiResponse<UUID> draft(@AuthenticationPrincipal Jwt jwt,@Valid @RequestBody Draft input) {
        return ApiResponse.success(contracts.save(actor(jwt),null,input));
    }

    @PutMapping(ADMIN+"/{id}")
    public ApiResponse<UUID> edit(@AuthenticationPrincipal Jwt jwt,@PathVariable UUID id,@Valid @RequestBody Draft input) {
        return ApiResponse.success(contracts.save(actor(jwt),id,input));
    }

    @PostMapping(ADMIN+"/{id}/actions")
    public ApiResponse<UUID> change(@AuthenticationPrincipal Jwt jwt,@PathVariable UUID id,@Valid @RequestBody Change input) {
        return ApiResponse.success(contracts.change(actor(jwt),id,input));
    }

    @PostMapping(value=ADMIN+"/{id}/files", consumes=MediaType.MULTIPART_FORM_DATA_VALUE)
    public ApiResponse<UUID> upload(@AuthenticationPrincipal Jwt jwt,@PathVariable UUID id,
            @RequestParam ResellerContractFiles.Kind kind,@RequestParam int revision,@RequestPart MultipartFile file) {
        return ApiResponse.success(files.upload(actor(jwt),id,kind,revision,file));
    }

    @GetMapping(ADMIN+"/files/{id}")
    public ResponseEntity<Resource> download(@PathVariable UUID id) {
        return files.download(id,null);
    }

    @GetMapping(PORTAL+"/files/{id}")
    @PreAuthorize("hasRole('RESELLER_ADMIN')")
    public ResponseEntity<Resource> downloadOwn(@AuthenticationPrincipal Jwt jwt,@PathVariable UUID id) {
        return files.download(id,revenue.activeResellerId(actor(jwt)));
    }

    private static UUID actor(Jwt jwt) { return UUID.fromString(jwt.getSubject()); }
}
