"""Simulated file-backed project only. No model, customer or host calls."""
from copy import deepcopy
import json
import unittest
import test_production_cli as baseline
from quality import score

class Quality159(unittest.TestCase):
    def setUp(self):
        f=self.f=baseline.ProductionCLI()
        f.setUp()
        self.addCleanup(f.doCleanups)

    def test_missing_audit_never_dispatches(self):
        f=self.f
        (f.root/"state/production-ledger.json").unlink()
        self.assertIn("audit",str(f.action("begin")["blockers"]))
        self.assertIn("blockers",f.action("brief"))
        self.assertEqual(f.audit()["status"],"source_checked")

    def test_census_unknown_or_unlinked(self):
        f=self.f
        for field,bad in (("status","conflict"),("source","references/style.txt"),("status","customer_confirmed"),
                          ("value","可能是推拉门"),("route",["corridor"]),("reverse","同上")):
            draft=deepcopy(f.audit_record)
            draft["items"]["area:r1"][field]=bad
            outcome=f.action("audit",audit=draft)
            self.assertIn("blockers",outcome)
            self.assertNotIn("已锁定",str(outcome))
        draft=deepcopy(f.audit_record)
        draft["census"]["opening"]=[]
        self.assertIn("反向清点",str(f.action("audit",audit=draft)))

    def test_missing_status_or_furniture(self):
        f=self.f
        path=f.root/"references/recognition/answers.json"
        obj=json.loads(path.read_text())
        obj["whole_house"]["constraints"]["entry floor"].pop("status")
        path.write_text(json.dumps(obj))
        f.refresh()
        self.assertIn("确认状态",str(f.action("begin")["blockers"]))
        obj["whole_house"]["constraints"]["entry floor"]["status"]="confirmed"
        obj["whole_house"]["rooms"]["r1"].pop("furniture")
        path.write_text(json.dumps(obj))
        f.refresh()
        self.assertIn("家具",str(f.action("begin")["blockers"]))

    def test_original_false_pass(self):
        f=self.f
        req=f.make_candidate_request("birdseye",6)
        for note in ("图中缺少门窗，布局不符","看不清","missing window","同上"):
            bad=deepcopy(req)
            bad["layout_results"]["area:r1"]["observed"]=note
            self.assertIn("须先核实",str(f.action("review",**bad)["blockers"]))
        self.assertIn("blockers",f.action("preview"))
        self.assertFalse(f.action("begin")["dispatch"])
        self.assertEqual(f.action("review",**req)["status"],"passed")

    def test_different_path_or_value(self):
        f=self.f
        req=f.make_candidate_request("birdseye",6)
        for key,val in (("route",["hall"]),("value","elsewhere")):
            bad=deepcopy(req)
            bad["layout_results"]["area:r1"][key]=val
            self.assertIn("blockers",f.action("review",**bad))
        req["notes"]="客户认为入口位置错误"
        self.assertIn("blockers",f.action("review",**req))

    def test_blank_candidate(self):
        f=self.f
        req=f.make_candidate_request("birdseye",8)
        path=f.root/req["file"]
        path.write_bytes(baseline.previous.fixtures.png(1672,941,gray=5))
        req["sha256"]=f.tool.digest_file(path)
        self.assertIn("纯色图",str(f.action("review",**req)))

    def test_unknown_same_ticket_new_evidence(self):
        f=self.f
        result,req=f.candidate("birdseye",1,"unknown")
        self.assertEqual(result["status"],"unknown")
        self.assertIn("blockers",f.action("shortlist"))
        req.update(scene="pass",review_details={})
        self.assertIn("blockers",f.action("review",**req))
        req["proof"]="evidence/verified.txt"
        f.f.write(req["proof"],"new simulated evidence")
        result=f.action("review",**req)
        self.assertEqual((result["status"],result["round"]),("passed",1))

    def test_threshold_does_not_cancel_critical_error(self):
        groups={str(i):"wall" for i in range(20)}
        results={k:dict(result="pass") for k in groups}
        results["2"]["result"]="fail"
        q=score(dict(groups=groups),results,{},{})
        self.assertEqual(q["score"],95)
        self.assertTrue(q["threshold_met"])
        self.assertEqual(q["veto"],["2"])

    def run_four(self):
        f=self.f
        for n,key in enumerate(("object:w1","constraint:entry floor","area:r1","furniture:r1"),1):
            req=f.make_candidate_request("birdseye",n)
            req["layout_results"][key]=dict(result="fail",observed="偏差 "+key,box=[.2,.2,.55,.55])
            result=f.action("review",**req)
            self.assertEqual(result["status"],"failed" if n<4 else "QA_REVIEW_REQUIRED",result)
            if n<4:
                self.assertIn("blockers",f.action("shortlist"))
        self.assertIn("blockers",f.action("begin"))
        self.assertIn("blockers",f.action("preview"))
        self.assertIn("blockers",f.action("pack"))
        return f.action("shortlist")

    def test_choice_and_recheck(self):
        f=self.f
        offer=self.run_four()
        self.assertEqual(offer["status"],"CHOICE_ONLY",offer)
        self.assertEqual([v["round"] for v in offer["options"]],[2,4])
        best=offer["options"][0]
        path="evidence/client.json"
        def choose(token):
            f.f.write(path,json.dumps(dict(schema_version=1,confirmed=True,offer=token,sha256=best["sha256"],provider="test",
                   feedback="按原图恢复入口地砖",fix_keys=["constraint:entry floor"])))
            return f.action("choose-repair",choice_evidence=path)
        self.assertIn("blockers",choose("old"))
        t=choose(offer["offer"])
        self.assertIn("protection",t,t)
        self.assertEqual(t["protection"]["protect_hash"],best["sha256"])
        self.assertIn("blockers",f.action("choose-repair",choice_evidence=path))
        self.assertIn("blockers",f.action("begin",view="room:Living"))
        result,_=f.candidate("birdseye",9,ticket=t)
        self.assertEqual((result["status"],result["quality"]["score"]),("passed",100))
        self.assertIn("blockers",f.action("begin",view="room:Living"))
        f.approve()
        self.assertTrue(f.action("begin",view="room:Living")["dispatch"])
        f.f.write(path,"changed")
        self.assertIn("blockers",f.action("preview"))

    def test_insufficient_intact_candidates(self):
        f=self.f
        self.run_four()
        rows=json.loads((f.root/"state/production-ledger.json").read_text())["rounds"]["birdseye"]
        for r in rows[:3]:
            (f.root/r["file"]).unlink()
        self.assertIn("不足两张",str(f.action("shortlist")["blockers"]))
