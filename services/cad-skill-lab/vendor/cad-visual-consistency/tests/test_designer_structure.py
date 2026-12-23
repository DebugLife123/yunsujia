import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from designer_defaults import build_defaults
from structure_review import audit

class DesignerStructureTests(unittest.TestCase):
    def setUp(self):
        self.objects=[{"id":"r","kind":"room","page":1},
                      {"id":"w","kind":"wall","page":1,"path":[[0,0],[1,0]]},
                      {"id":"d","kind":"door","page":1,"xy":[.5,0],"wall_id":"w","sides":["r","outside"]}]
        self.review={"scope":"whole_plan","reviewer":"fixture","expected":{"room":["r"],"wall":["w"],"door":["d"],"window":[]},"absence_evidence":{"window":"interior detail example"}}
    def test_reviewed_inventory(self):
        self.assertEqual([],audit(self.objects,self.review))
    def test_missing_opening(self):
        self.review["expected"]["door"].append("d2")
        self.assertTrue(audit(self.objects,self.review))
    def test_wrong_wall_and_adjacency(self):
        self.objects[-1].update(wall_id="missing",sides=["r","r"])
        self.assertEqual(2,len(audit(self.objects,self.review)))
    def test_opening_off_wall(self):
        self.objects[-1]["xy"]=[.5,.2]
        self.assertTrue(audit(self.objects,self.review))
    def test_unreviewed_inventory(self):
        self.assertTrue(audit(self.objects,{}))
    def test_cross_designer_profile(self):
        with self.assertRaises(ValueError):
            build_defaults("A","p",{"owner":"B"},{"owner":"A","project_id":"p"})
    def test_cross_project_brief(self):
        with self.assertRaises(ValueError):
            build_defaults("A","p",None,{"owner":"A","project_id":"q"})
    def test_project_style_first(self):
        p={"owner":"A","reuse_enabled":True,"preferences":{"style_tags":["old"],"wall":12}}
        b={"owner":"A","project_id":"p","preferences":{"style_tags":["new"]}}
        self.assertEqual({"style_tags":{"value":["new"],"source":"current_project"}},build_defaults("A","p",p,b))
