"""Local version/evidence guard only. No CAD inference or account authentication."""
import hashlib
import math
import json


def signature(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()).hexdigest()


def check_recognition(root, project, snapshot_id, safe, digest, stage=None):
    # Absence/false remains legacy mode; init --recognition explicitly enables it.
    enabled = project.get("recognition_required", False)
    if not isinstance(enabled, bool):
        raise ValueError("recognition_required must be boolean")
    if not enabled:
        return [], ["Recognition guard not enabled (legacy record mode)."]
    path = safe(root, "state/recognition-confirmation.json", file=True)
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("schema_version") != 1:
        raise ValueError("Invalid recognition confirmation schema")
    blockers = []
    basis = data.get("basis")
    if not isinstance(basis, dict):
        raise ValueError("Missing recognition basis")
    for key in ("project_id", "snapshot_id", "run_id", "rules_version"):
        if not isinstance(basis.get(key), str) or not basis[key].strip():
            raise ValueError("Missing recognition basis: " + key)
    if basis["project_id"] != project["project_id"] or basis["snapshot_id"] != snapshot_id:
        blockers.append("Recognition source/project version is stale")
    for name in ("prediction", "answers"):
        record = basis.get(name)
        if not isinstance(record, dict):
            raise ValueError("Missing basis file: " + name)
        file = safe(root, record.get("path"), file=True)
        if not record["path"].startswith("references/recognition/"):
            raise ValueError("Recognition basis must be tracked under references/recognition/")
        if record.get("sha256") != digest(file):
            blockers.append("Recognition " + name + " hash changed")
    prediction_path = safe(root, basis["prediction"]["path"], file=True)
    prediction = json.loads(prediction_path.read_text(encoding="utf-8"))
    if not isinstance(prediction, dict):
        raise ValueError("Prediction must be an object")
    objects = prediction.get("objects")
    if not isinstance(objects, list) or not objects:
        blockers.append("No located recognition objects")
    else:
        ids = set()
        for item in objects:
            if not isinstance(item, dict):
                raise ValueError("Malformed recognition object")
            point = item.get("xy")
            if (not isinstance(item.get("id"), str) or not item["id"].strip() or item["id"] in ids
                    or not isinstance(item.get("kind"), str) or not item["kind"].strip()
                    or not isinstance(item.get("evidence"), str) or not item["evidence"].strip()
                    or type(item.get("page")) is not int or item["page"] < 1
                    or not isinstance(point, list) or len(point) != 2
                    or not all(type(v) in (float, int) and math.isfinite(v) and 0 <= v <= 1 for v in point)):
                raise ValueError("Invalid located object ID, type, page, coordinates or evidence")
            ids.add(item["id"])
    if project.get("structure_inventory") == 1:
        from structure_review import audit
        answers_ref = basis["answers"]["path"]
        answers = json.loads(safe(root, answers_ref, file=True).read_text(encoding="utf-8"))
        blockers.extend(audit(objects or [], answers.get("inventory_review")))
    source = prediction.get("source_path")
    if not isinstance(source, str) or not source.startswith("inputs/"):
        blockers.append("Missing original input reference")
    elif digest(safe(root, source, file=True)) != prediction.get("source_sha256"):
        blockers.append("Original input reference changed")
    issues = data.get("issues")
    if not isinstance(issues, list):
        raise ValueError("issues must be a list")
    from provider_review import stage_issues
    active, _ = stage_issues(issues, project, stage)
    seen = set()
    for issue in issues:
        if not isinstance(issue, dict) or not isinstance(issue.get("id"), str) or not issue["id"] or issue["id"] in seen:
            raise ValueError("Invalid/duplicate issue ID")
        seen.add(issue["id"])
        if issue.get("severity") not in ("critical", "noncritical"):
            raise ValueError("Invalid issue severity")
        if issue.get("status") not in ("open", "unknown", "conflict", "resolved"):
            raise ValueError("Invalid issue status")
        if issue in active and issue["severity"] == "critical" and issue["status"] != "resolved":
            blockers.append("Unresolved critical recognition issue: " + issue["id"])
        if issue["status"] == "resolved":
            if not issue.get("reviewer") or not issue.get("evidence"):
                blockers.append("Resolved issue lacks reviewer/evidence: " + issue["id"])
            for evidence in issue.get("evidence", []):
                safe(root, evidence, file=True)
    if project.get("provider_review_required") is True:
        from provider_review import review_state
        answers = json.loads(safe(root, basis["answers"]["path"], file=True).read_text(encoding="utf-8-sig"))
        pending, awaiting = review_state(issues, answers, prediction.get("source_sha256"),
                                         basis["run_id"], "customer", project["project_id"], active=active)
        blockers.extend("Provider clarification pending: "+item["issue_id"] for item in pending)
        blockers.extend("Provider answer awaiting review: "+key for key in awaiting)
    approval = data.get("approval")
    expected = signature({"basis": basis, "issues": issues})
    if not isinstance(approval, dict) or approval.get("status") != "confirmed":
        blockers.append("Structure confirmation pending")
    else:
        if approval.get("signature") != expected:
            blockers.append("Structure confirmation is stale")
        if not approval.get("reviewer") or not approval.get("confirmed_at") or not approval.get("evidence"):
            blockers.append("Structure confirmation lacks provenance")
        for evidence in approval.get("evidence", []):
            safe(root, evidence, file=True)
    return blockers, ["Recognition guard verifies records only, not answer truth or geometry."]
