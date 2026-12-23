"""Room integration cases. Synthetic drawings, no customer data."""
import json
import unittest
from copy import deepcopy
import test_production_cli as cli
from review_gate import room_retry

ROOM="room:Living"


class RoomGuard(unittest.TestCase):
    def setUp(self):
        f=self.f=cli.ProductionCLI()
        f.setUp()
        self.addCleanup(f.doCleanups)
        f.candidate("birdseye",15)
        f.approve()

    def test_baseline_cannot_waive_room_card(self):
        f=self.f
        preview=f.action("preview")
        bad=f.raw("approve-bird",provider="fixture",text="use fourth",scope="all",
                  evidence="evidence/review.txt",sha256=preview["sha256"],snapshot=preview["snapshot"])
        self.assertIn("blockers",bad)
        self.assertIn("blockers",f.raw("begin",view=ROOM,room_card=None))
        template=f.raw("brief",view=ROOM)["room_template"]
        self.assertIn("blockers",f.raw("begin",view=ROOM,room_card=template))
        self.assertIn("blockers",f.raw("pack"))

    def test_reference_and_observation_gaps(self):
        f=self.f
        t=f.raw("begin",view=ROOM)
        self.assertEqual(list(t["reference_images"]),["cad_detail","bird_detail","cad","bird"])
        req=f.make_candidate_request(ROOM,28,ticket=t)
        for field,key in (("actual_reference_images","bird_detail"),("room_results","boundary"),
                          ("room_results","scale"),("room_results","furniture:r1/sofa")):
            bad=deepcopy(req)
            del bad[field][key]
            self.assertIn("blockers",f.raw("review",**bad))
        (f.root/t["reference_images"]["cad_detail"]).write_bytes(b"changed")
        self.assertIn("blockers",f.raw("review",**req))

    def test_wall_and_proportion_regenerate_then_stop(self):
        f=self.f
        old=[]
        for n,(key,problem) in enumerate([("boundary","沙发远端短墙缺失"),("scale","客厅狭长"),("boundary","电视深槽")]):
            t=f.raw("begin",view=ROOM)
            if n:
                self.assertTrue(t["action"].startswith("regenerate"))
                self.assertFalse(set(old).intersection(t["inputs"]))
                self.assertFalse(t["protection"])
            req=f.make_candidate_request(ROOM,40+n,ticket=t)
            old.append(req["file"])
            req["room_results"][key].update(result="fail",observed=problem,box=[0,0,1,1])
            result=f.raw("review",**req)
            self.assertEqual(result["status"],"failed" if n<2 else "QA_REVIEW_REQUIRED")
        self.assertIn("blockers",f.raw("begin",view=ROOM))

    def test_chair_count_vetoes_text_pass(self):
        f=self.f
        t=f.raw("begin",view=ROOM)
        card=deepcopy(t["room_card"])
        f.raw("reconcile",view=ROOM,ticket=t["ticket"],outcome="never_dispatched",
              reviewer="test",notes="test no dispatch",evidence="evidence/review.txt")
        card["items"]["furniture:r1"][0].update(name="双客椅",count=2)
        t=f.raw("begin",view=ROOM,room_card=card)
        req=f.make_candidate_request(ROOM,29,ticket=t)
        result=f.raw("review",**req)
        self.assertEqual(result["retry"],"regenerate")
        self.assertIn("room:furniture:r1/双客椅",result["differences"])

    def test_style_only_still_local(self):
        f=self.f
        req=f.make_candidate_request(ROOM,51)
        stage=f.raw("review",**req)
        style=f.style_request(req,stage)
        style["style_results"]["material"].update(result="fail",box=[.2,.2,.35,.4],observed="小几木纹变成金属")
        self.assertEqual(f.raw("style-review",**style)["status"],"failed")
        t=f.raw("begin",view=ROOM)
        self.assertEqual(t["reference_images"]["repair"],req["file"])
        self.assertEqual(room_retry({"style:material":{},"room:scale":{}}),"regenerate")

    def test_changed_evidence_blocks_style(self):
        f=self.f
        req=f.make_candidate_request(ROOM,31)
        stage=f.raw("review",**req)
        path=f.root/"state/production-ledger.json"
        ledger=json.loads(path.read_text())
        ledger["rounds"][ROOM][-1]["room_results"]["scale"]["observed"]="changed"
        path.write_text(json.dumps(ledger))
        self.assertIn("blockers",f.raw("style-review",**f.style_request(req,stage)))
