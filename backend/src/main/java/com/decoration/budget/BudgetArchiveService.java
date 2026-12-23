package com.decoration.budget;

import com.decoration.business.IdempotencyStore;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static com.decoration.budget.BudgetDtos.EstimateRequest;
import static com.decoration.budget.BudgetDtos.EstimateResult;
import static com.decoration.budget.BudgetDtos.SavedBudget;

/** 保存与查询试算结果。快照落库后不再随报价变动，否则历史预算会「漂移」。 */
@Service
public class BudgetArchiveService {
    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;
    private final IdempotencyStore idempotency;

    public BudgetArchiveService(JdbcTemplate jdbc, ObjectMapper objectMapper, IdempotencyStore idempotency) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
        this.idempotency = idempotency;
    }

    @Transactional
    public SavedBudget save(UUID ownerId, String key, EstimateRequest request, EstimateResult result) {
        var id = idempotency.reserve(ownerId, key, "budget", request, UUID.randomUUID());
        var existing = findByOwner(ownerId, id);
        if (existing != null) return existing;
        var now = Timestamp.from(Instant.now());
        jdbc.update("""
                insert into project_budget_estimates(id, owner_id, project_id, pricing_mode, model_version,
                    input_json, result_json, total_low, total_high, data_quality, created_at)
                values (?, ?, ?, ?, ?, cast(? as jsonb), cast(? as jsonb), ?, ?, ?, ?)
                """, id, ownerId, request.projectId(), result.pricingMode(), result.modelVersion(),
                writeJson(request), writeJson(result), result.totalLow(), result.totalHigh(),
                result.dataQuality(), now);
        return new SavedBudget(id, request.projectId(), result.pricingMode(), result.modelVersion(),
                result.totalLow(), result.totalHigh(), result.dataQuality(), result,
                objectMapper.valueToTree(request), now.toInstant());
    }

    public SavedBudget findByOwner(UUID ownerId, UUID id) {
        var rows = jdbc.query("""
                select id, project_id, pricing_mode, model_version, total_low, total_high,
                       data_quality, result_json, input_json, created_at
                from project_budget_estimates where owner_id = ? and id = ?
                """, this::mapSavedBudget, ownerId, id);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    public List<SavedBudget> list(UUID ownerId, UUID projectId) {
        var sql = new StringBuilder("""
                select id, project_id, pricing_mode, model_version, total_low, total_high,
                       data_quality, result_json, input_json, created_at
                from project_budget_estimates where owner_id = ?
                """);
        var args = new ArrayList<Object>();
        args.add(ownerId);
        if (projectId != null) {
            sql.append(" and project_id = ?");
            args.add(projectId);
        }
        sql.append(" order by created_at desc limit 50");
        return jdbc.query(sql.toString(), this::mapSavedBudget, args.toArray());
    }

    @Transactional
    public boolean delete(UUID ownerId, UUID id) {
        var changed = jdbc.update("delete from project_budget_estimates where owner_id = ? and id = ?",
                ownerId, id);
        return changed > 0;
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception exception) {
            throw new IllegalStateException("Unable to serialize budget payload", exception);
        }
    }

    private SavedBudget mapSavedBudget(ResultSet row, int rowNumber) throws SQLException {
        var resultJson = row.getString("result_json");
        var inputJson = row.getString("input_json");
        EstimateResult result;
        JsonNode input;
        try {
            result = objectMapper.readValue(resultJson, EstimateResult.class);
            input = objectMapper.readTree(inputJson);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to read stored budget payload", exception);
        }
        return new SavedBudget(row.getObject("id", UUID.class), row.getObject("project_id", UUID.class),
                row.getString("pricing_mode"), row.getString("model_version"), row.getBigDecimal("total_low"),
                row.getBigDecimal("total_high"), row.getString("data_quality"), result, input,
                row.getTimestamp("created_at").toInstant());
    }
}
