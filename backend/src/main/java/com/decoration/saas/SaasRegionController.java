package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
public class SaasRegionController {
    private final SaasRegionCatalog regions;

    public SaasRegionController(SaasRegionCatalog regions) {
        this.regions = regions;
    }

    @GetMapping("/api/v1/regions/provinces")
    public ApiResponse<List<SaasRegionCatalog.ProvinceOption>> provinces(
            @RequestParam(required = false) String promotionCode) {
        return ApiResponse.success(regions.provinces(promotionCode));
    }
}
