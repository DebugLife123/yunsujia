import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
import test_recognition_guard as previous
from recognition_guard import signature

class ProviderFlow(unittest.TestCase):
    def setUp(self):
        self.f=previous.RecognitionGuardTests()
        self.f.setUp()
        self.addCleanup(self.f.doCleanups)
        self.f.p["provider_review_required"]=True
        self.f.f.save(self.f.p)
        self.f.data["issues"]=[{"id":"q1","status":"open","severity":"noncritical","location":"第1页客厅左侧","observation":"双虚线","reason":"图例未说明"}]
        self.f.sign();self.f.save()
    def cmd(self,name,*opts):
        script=Path(__file__).resolve().parents[1]/"scripts/project_tool.py"
        r=subprocess.run([sys.executable,"-B",os.environ.get("CAD_TEST_ENTRY",str(script)),name,str(self.f.f.root),*opts],capture_output=True,text=True)
        return r.returncode,json.loads(r.stdout)
    def resolve(self):
        basis=self.f.data["basis"]
        h=previous.fixtures.tool.digest_file
        r={"status":"confirmed","source_sha256":h(self.f.f.root/"inputs/fixture.pdf"),"run_id":basis["run_id"],"provider_ref":"test-submitter","meaning":"演示符号","basis":"同版图例"}
        path=self.f.f.write("references/recognition/answers.json",json.dumps({"provider_replies":{"q1":r}}))
        basis["answers"]["sha256"]=h(path)
        basis["snapshot_id"]=previous.fixtures.tool.current_manifest(self.f.f.root,self.f.p)["snapshot_id"]
        self.f.data["issues"][0].update(status="resolved",reviewer="test",evidence=["evidence/review.txt"])
        self.f.sign();self.f.save()
    def test_both_roles_ask_same_point(self):
        for role in ("customer","designer"):
            code,data=self.cmd("provider-questions","--role",role)
            self.assertEqual(code,0)
            self.assertIn("双虚线",data["questions"][0]["question"])
    def test_unresolved_noncritical_blocks(self):
        self.assertEqual(self.cmd("recognition-check")[0],2)
    def test_provider_resolves_current_version(self):
        self.resolve()
        self.assertEqual(self.cmd("provider-questions")[1]["questions"],[])
        self.assertEqual(self.cmd("recognition-check")[0],0)
    def test_old_reply_does_not_resolve_new_run(self):
        self.resolve()
        self.f.data["basis"]["run_id"]="new"
        self.f.sign();self.f.save()
        self.assertEqual(self.cmd("provider-questions")[1]["questions"],[])
        self.assertEqual(self.cmd("provider-questions")[1]["awaiting_review"],["q1"])
        self.assertEqual(self.cmd("recognition-check")[0],2)
