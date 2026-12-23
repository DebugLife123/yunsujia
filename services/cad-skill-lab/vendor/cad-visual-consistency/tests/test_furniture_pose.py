"""Compare structured plan-space facts with candidate observations."""
from copy import deepcopy
import unittest
import test_production_cli as cli
import spatial

KEY="furniture:r1/沙发"
POSE=dict(wall="object:w1",direction="toward",target="anchor:r1:tv",relation="plan_right",relative_to="object:table")


class FurniturePose(unittest.TestCase):
    def setUp(self):
        self.item=dict(name="沙发",count=1,position="靠右墙",facing="朝向电视",appearance="米色",
                       visibility="visible",by="",pose=POSE.copy())
        self.row=dict(room_checks={KEY:"1 件，靠右墙，朝向电视，米色。应见"},
                      room_card=dict(items={"furniture:r1":[self.item]}))
        self.observation=dict(count=1,visibility="visible",observed="沙发靠右墙，朝向电视",
                              result="pass",box=[.5,.1,.9,.7],pose=POSE.copy())
    def inspect(self,**edits):
        actual=dict(self.observation,**edits)
        return spatial.inspect_room({"room_results":{KEY:actual}},self.row)

    def test_reversed_wall_and_direction_even_if_marked_pass(self):
        for text in ("沙发靠左墙，背对电视","沙发靠左墙","沙发背对电视"):
            self.assertIn("room:"+KEY,self.inspect(observed=text))
        self.assertFalse(self.inspect())
        self.assertFalse(self.inspect(observed="沙发在镜头左侧，朝向电视"))
    def test_each_field_is_independently_enforced(self):
        for k,v in dict(wall="object:w2",direction="away",target="object:table",
                        relation="plan_left",relative_to="object:w2").items():
            with self.subTest(field=k):
                diff=self.inspect(pose=dict(POSE,**{k:v}))
                self.assertEqual(diff["room:"+KEY]["result"],"fail")
    def test_missing_or_unverified(self):
        for k in POSE:
            p=POSE.copy()
            del p[k]
            with self.assertRaises(ValueError):
                self.inspect(pose=p)
        self.assertEqual(self.inspect(result="unknown",pose=None)["room:"+KEY]["result"],"unknown")
    def test_cross_view_uses_plan_coordinates(self):
        card=self.row["room_card"]
        other=deepcopy(card)
        seat=other["items"]["furniture:r1"][0]
        seat.update(visibility="outside")
        spatial.compare_furniture_cards(card,other)
        seat["pose"]["wall"]="object:w2"
        with self.assertRaises(ValueError):
            spatial.compare_furniture_cards(card,other)
    def test_partly_visible_or_occluded(self):
        self.item["visibility"]="partial"
        self.assertFalse(self.inspect(visibility="partial",pose={"wall":"object:w1"}))
        self.assertTrue(self.inspect(visibility="partial",pose={"wall":"object:w2"}))
        self.item.update(visibility="blocked",by="object:w1")
        with self.assertRaises(ValueError):
            self.inspect(visibility="blocked",by="object:w1")
        self.assertFalse(self.inspect(visibility="blocked",by="object:w1",pose=None,observed="隔墙挡住沙发"))
    def test_room_and_reference_binding(self):
        ctx=dict(groups={"object:w1":"wall"},members={"w1":["r1"]},master={"anchor:r1:tv":{},"object:table":{}})
        spatial.check_pose(ctx,self.row["room_card"],KEY,self.item)
        for k,v in [("relative_to",KEY),("target","object:invented"),("wall","object:table")]:
            item=dict(self.item,pose=dict(POSE,**{k:v}))
            with self.assertRaises(ValueError):
                spatial.check_pose(ctx,self.row["room_card"],KEY,item)
        ctx["members"]["w1"]=["another"]
        with self.assertRaises(ValueError):
            spatial.check_pose(ctx,self.row["room_card"],KEY,self.item)

    def test_real_cli_rejects_bad_pose_and_disallows_wrong_reference(self):
        f=cli.ProductionCLI()
        f.setUp()
        self.addCleanup(f.doCleanups)
        f.candidate("birdseye",16)
        f.approve()
        view="room:Living"
        req=f.make_candidate_request(view,35)
        item=req["room_results"]["furniture:r1/sofa"]
        pose=item.pop("pose")
        self.assertIn("blockers",f.raw("review",**req))
        item["pose"]=dict(pose,direction="away")
        result=f.raw("review",**req)
        self.assertEqual((result["status"],result["retry"]),("failed","regenerate"))
        self.assertNotIn(req["file"],f.raw("begin",view=view)["inputs"])
