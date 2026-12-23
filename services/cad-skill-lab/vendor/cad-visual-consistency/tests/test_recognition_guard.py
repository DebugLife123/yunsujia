import copy
import json
import unittest
import test_project_tool as fixtures
import recognition_guard as guard


class RecognitionGuardTests(unittest.TestCase):
    def setUp(self):
        self.f = fixtures.ProjectToolTests()
        self.f.setUp()
        self.addCleanup(self.f.doCleanups)
        self.f.write("references/recognition/prediction.json", "{}")
        self.f.write("references/recognition/answers.json", "{}")
        from io import BytesIO
        from PIL import Image
        buf=BytesIO()
        im=Image.new("RGB",(240,180),"white")
        im.paste("black",(25,45,160,50))
        im.save(buf,format="PDF")
        source = self.f.write("inputs/fixture.pdf",buf.getvalue())
        import hashlib
        prediction = {"source_path":"inputs/fixture.pdf","source_sha256":hashlib.sha256(source.read_bytes()).hexdigest(),
                      "objects":[{"id":"r1","kind":"room","page":1,"xy":[0.4,0.5],"evidence":"synthetic"}]}
        self.f.write("references/recognition/prediction.json", json.dumps(prediction))
        self.p = self.f.ready()
        self.p["recognition_required"] = True
        self.f.save(self.p)
        tool = fixtures.tool
        self.data = {"schema_version": 1, "basis": {
            "project_id": self.p["project_id"],
            "snapshot_id": tool.current_manifest(self.f.root, self.p)["snapshot_id"],
            "run_id": "synthetic-1", "rules_version": "1.2",
            "prediction": {"path": "references/recognition/prediction.json", "sha256": tool.digest_file(self.f.root/"references/recognition/prediction.json")},
            "answers": {"path": "references/recognition/answers.json", "sha256": tool.digest_file(self.f.root/"references/recognition/answers.json")}},
            "issues": [], "approval": {"status": "confirmed", "reviewer": "Synthetic reviewer", "confirmed_at": "2000-01-01", "evidence": ["evidence/review.txt"]}}
        self.sign()
        self.save()

    def sign(self):
        self.data["approval"]["signature"] = guard.signature({"basis": self.data["basis"], "issues": self.data["issues"]})

    def save(self):
        fixtures.tool.atomic_json(self.f.root, "state/recognition-confirmation.json", self.data)

    def check(self):
        return fixtures.tool.check(self.f.root)

    def test_valid_records_ready_but_not_geometry(self):
        result = self.check()
        self.assertTrue(result["records_ready_for_human_review"], result)
        self.assertTrue(result["record_consistency_only"])

    def test_missing_confirmation_cannot_pass(self):
        (self.f.root/"state/recognition-confirmation.json").unlink()
        self.assertFalse(self.check()["records_ready_for_human_review"])

    def test_answer_changed_without_record_update_blocks(self):
        self.f.write("references/recognition/answers.json", '{"window":true}')
        self.assertTrue(any("answers hash changed" in b for b in self.check()["blockers"]))

    def test_prediction_changed_blocks(self):
        self.f.write("references/recognition/prediction.json", '{"walls":[]}')
        self.assertTrue(any("prediction hash changed" in b for b in self.check()["blockers"]))

    def test_other_project_confirmation_blocks(self):
        self.data["basis"]["project_id"] = "different-project"
        self.sign(); self.save()
        self.assertTrue(any("project version is stale" in b for b in self.check()["blockers"]))

    def test_new_issue_invalidates_confirmation(self):
        self.data["issues"] = [{"id":"window-1", "severity":"critical", "status":"unknown"}]
        self.save()
        result = self.check()
        self.assertTrue(any("confirmation is stale" in b for b in result["blockers"]))
        self.assertTrue(any("Unresolved critical" in b for b in result["blockers"]))

    def test_unknown_or_conflict_not_fixed_by_signing(self):
        for status in ("unknown", "conflict", "open"):
            self.data["issues"] = [{"id":"window-1", "severity":"critical", "status":status}]
            self.sign(); self.save()
            self.assertTrue(any("Unresolved critical" in b for b in self.check()["blockers"]))

    def test_resolved_without_evidence_blocks(self):
        self.data["issues"] = [{"id":"window-1", "severity":"critical", "status":"resolved"}]
        self.sign(); self.save()
        self.assertFalse(self.check()["records_ready_for_human_review"])

    def test_pending_or_missing_approval_provenance_blocks(self):
        original = copy.deepcopy(self.data)
        for key in ("reviewer", "confirmed_at", "evidence"):
            self.data = copy.deepcopy(original)
            del self.data["approval"][key]
            self.save()
            self.assertFalse(self.check()["records_ready_for_human_review"])

    def test_reference_outside_tracking_rejected(self):
        self.f.write("state/prediction.json", "{}")
        self.data["basis"]["prediction"]["path"] = "state/prediction.json"
        self.sign(); self.save()
        self.assertTrue(self.check()["errors"])

    def test_duplicate_issue_id_rejected(self):
        issue = {"id":"x", "severity":"noncritical", "status":"open"}
        self.data["issues"] = [issue, copy.deepcopy(issue)]
        self.sign(); self.save()
        self.assertTrue(self.check()["errors"])

    def test_invalid_enable_flag_rejected(self):
        self.p["recognition_required"] = "false"
        self.f.save(self.p)
        self.assertTrue(self.check()["errors"])

    def test_pregeneration_check_does_not_require_output_images(self):
        self.p["outputs"] = []
        self.f.save(self.p)
        (self.f.root/"outputs/birdseye/bird.txt").unlink()
        result = fixtures.tool.recognition_check(self.f.root)
        self.assertTrue(result["recognition_records_current"], result)
        self.assertFalse(self.check()["records_ready_for_human_review"])

    def test_pregeneration_check_rejects_legacy_mode(self):
        self.p.pop("recognition_required")
        self.f.save(self.p)
        self.assertFalse(fixtures.tool.recognition_check(self.f.root)["recognition_records_current"])

    def test_empty_prediction_is_blocked_even_if_freshly_approved(self):
        path = self.f.write("references/recognition/prediction.json","{}")
        self.data["basis"]["prediction"]["sha256"] = fixtures.tool.digest_file(path)
        self.data["basis"]["snapshot_id"] = fixtures.tool.current_manifest(self.f.root,self.p)["snapshot_id"]
        self.sign(); self.save()
        self.assertIn("No located recognition objects", fixtures.tool.recognition_check(self.f.root)["blockers"])
