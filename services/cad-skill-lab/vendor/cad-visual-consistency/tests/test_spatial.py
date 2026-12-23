"""Sightlines and review sequencing, using synthetic fixtures only."""
import json
import unittest
from copy import deepcopy
import test_production_cli as cli
import spatial

ROOM="room:Living"
PATCH=[.2,.2,.55,.55]

class Sight(unittest.TestCase):
    def setUp(self):
        self.f=cli.ProductionCLI()
        self.f.setUp()
        self.addCleanup(self.f.doCleanups)

    def save_plan(self, **approval):
        f=self.f
        f.f.write(f.plan_path,json.dumps(f.plan))
        basis=f.action("scope",source="inputs/fixture.pdf")
        path=f.f.write("evidence/scope.json",json.dumps(dict(basis,confirmed=True,**approval)))
        f.plan["approval"]["sha256"]=f.tool.digest_file(path)
        f.f.write(f.plan_path,json.dumps(f.plan))
        f.refresh()

    def room(self):
        self.f.candidate("birdseye",33)
        self.f.approve()
        return self.f.action("begin",view=ROOM)

    def test_no_style_shortcut(self):
        f=self.f
        req=f.make_candidate_request("birdseye",1)
        self.assertIn("blockers",f.raw("style-review",ticket=req["ticket"]))
        self.assertIn("blockers",f.raw("review",**req,style_results={}))
        result=f.raw("review",**req)
        self.assertEqual(result["status"],"structure_passed")
        for act in ("begin","preview","pack"):
            self.assertIn("blockers",f.action(act))
        style=f.style_request(req,result)
        self.assertIn("blockers",f.raw("style-review",**dict(style,structure_receipt="old")))
        self.assertIn("blockers",f.raw("style-review",**dict(style,sha256="other")))
        self.assertEqual(f.raw("style-review",**style)["status"],"passed")

    def test_entrance_wall_masks_island(self):
        f=self.f
        card=f.plan["views"][ROOM]["frame"]
        card["rules"]["furniture:r1"].update(expect="blocked",by="object:w1",basis="岛台在右侧转折墙之后")
        self.save_plan()
        ticket=self.room()
        self.assertNotIn("furniture:r1",ticket["layout_checks"])
        self.assertIn("应被遮住",ticket["prompt"])
        req=f.make_candidate_request(ROOM,4,ticket=ticket)
        req["spatial_results"]["furniture:r1"]=dict(observed="岛台完整露出",actual="visible",box=PATCH)
        req["spatial_results"]["柱"].update(actual="present",box=PATCH,observed="中间出现独立柱")
        result=f.raw("review",**req)
        self.assertEqual(result["status"],"failed")
        self.assertEqual(set(result["differences"]),{"spatial:柱","spatial:furniture:r1"})
        self.assertLess(result["quality"]["score"],100)
        repair=f.action("begin",view=ROOM)
        self.assertIn("岛台完整露出",repair["prompt"])
        fixed=f.make_candidate_request(ROOM,5,ticket=repair)
        fixed["repair_review"].pop("whole")
        self.assertIn("blockers",f.action("review",**fixed))
        fixed["repair_review"]["whole"]=dict(result="pass",observed="通道右转，整景未增加开口")
        self.assertEqual(f.action("review",**fixed)["status"],"passed")

    def test_wrong_host_wall_even_if_style_matches(self):
        f=self.f
        f.plan["views"][ROOM]["frame"]["rules"]["cook"]=dict(field="host_wall",ref="furniture:r1",expect="object:w1",basis="灶台位于端墙")
        self.save_plan()
        req=f.make_candidate_request(ROOM,5,ticket=self.room())
        req["spatial_results"]["cook"].update(actual="window-wall",observed="灶和水槽位于同一排窗下",box=PATCH)
        res=f.raw("review",**req)
        self.assertEqual(res["status"],"failed")
        self.assertIn("spatial:cook",res["quality"]["veto"])
        self.assertIn("blockers",f.raw("style-review",view=ROOM,ticket=req["ticket"]))

    def test_partial_cannot_certify_interior(self):
        f=self.f
        card=f.plan["views"][ROOM]["frame"]
        card["rules"]["object:a1"].update(expect="partial",by="object:w1",exposed="仅右门框及台盆一角")
        self.save_plan()
        t=self.room()
        self.assertNotIn("object:a1",t["layout_checks"])
        req=f.make_candidate_request(ROOM,6,ticket=t)
        req["spatial_results"]["object:a1"].update(exposed="马桶和淋浴全部可见",box=PATCH)
        self.assertEqual(f.raw("review",**req)["status"],"failed")

    def test_invalid_camera_and_missing_visibility(self):
        f=self.f
        frame=f.plan["views"][ROOM]["frame"]
        frame["aim"]=frame["eye"]
        self.save_plan()
        self.assertIn("目标点",str(f.action("brief",view=ROOM)))
        frame["aim"]=[.4,.1]
        del frame["rules"]["object:a1"]
        self.save_plan()
        self.assertIn("可见性",str(f.action("brief",view=ROOM)))

    def test_opaque_span_is_not_glazing(self):
        frame=dict(eye=[.5,.9],aim=[.5,.1])
        objects=dict(w=dict(id="w",kind="wall",page=1,path=[[.2,.4],[.8,.4]],opaque_segments=[0]),
                     table=dict(page=1,kind="furniture",xy=[.5,.2]))
        rule=dict(ref="object:table",expect="visible")
        with self.assertRaisesRegex(ValueError,"实墙"):
            spatial.check_ray(frame,objects,rule,ROOM)
        objects["w"]["opaque_segments"]=[]
        spatial.check_ray(frame,objects,rule,ROOM)

    def test_style_fix_restarts_geometry(self):
        f=self.f
        req=f.make_candidate_request("birdseye",7)
        first=f.raw("review",**req)
        style=f.style_request(req,first)
        style["style_results"]["material"]=dict(result="fail",observed="按约定应为石材，现为木地板",box=PATCH)
        self.assertEqual(f.raw("style-review",**style)["status"],"failed")
        t=f.action("begin")
        self.assertIn("style:material",t["prompt"])
        self.assertIn("blockers",f.raw("style-review",**style))
        new=f.make_candidate_request("birdseye",8,ticket=t)
        new["spatial_results"]["同层"].update(actual="step",observed="餐区新增一级台阶",box=PATCH)
        self.assertEqual(f.raw("review",**new)["status"],"failed")

    def test_missing_relationship_or_whole_image_box(self):
        f=self.f
        req=f.make_candidate_request("birdseye",6)
        bad=deepcopy(req)
        bad["spatial_results"].pop("柱")
        self.assertIn("blockers",f.action("review",**bad))
        req["spatial_results"]["同层"].update(actual="step",observed="出现高差",box=[0,0,1,1])
        self.assertIn("覆盖整图",str(f.action("review",**req)))
        with self.assertRaises(ValueError):
            spatial.local_only([[0,0,.5,1],[.5,0,1,1]])

    def test_reverse_sides(self):
        f=self.f
        card=f.plan["views"][ROOM]["frame"]
        card["rules"]["seat"]=dict(field="side",ref="furniture:r1",relative_to="object:a1",expect="right",basis="镜头中座位位于开口右边")
        self.save_plan()
        req=f.make_candidate_request(ROOM,2,ticket=self.room())
        req["layout_results"]["furniture:r1"]["box"]=[.1,.1,.2,.2]
        req["layout_results"]["object:a1"]["box"]=[.7,.1,.9,.4]
        self.assertIn("左右结论",str(f.action("review",**req)))
        req["spatial_results"]["seat"].update(actual="left",box=PATCH)
        self.assertEqual(f.raw("review",**req)["status"],"failed")

    def test_withdraw_incorrect_room(self):
        f=self.f
        t=self.room()
        _,req=f.candidate(ROOM,2,ticket=t)
        res=f.action("reject-view",view=ROOM,sha256=req["sha256"],snapshot=f.action("brief")["snapshot"],
                     evidence="evidence/review.txt",reviewer="fixture",location="入口",box=PATCH,
                     expected="通道仅露沙发一角",observed="从入口看到整扇餐厅窗")
        self.assertEqual(res["status"],"failed")
        self.assertIn("blockers",f.action("pack"))
        self.assertIn("整扇餐厅窗",f.action("begin",view=ROOM)["prompt"])

    def test_visible_drafts_are_not_approved(self):
        f=self.f
        t=f.action("begin")
        self.assertEqual(t["action"],"generate_visible_draft")
        self.assertFalse(t["delivery_allowed"])
        self.assertIn("blockers",f.action("preview"))

    def test_cross_room_first_with_dependency(self):
        plan=dict(views={"room:bed":dict(frame=cli.sample_frame()),"room:entry":dict(frame=dict(cross_space=True))})
        ctx=dict(views=list(plan["views"]))
        self.assertEqual(spatial.sequence(ctx,plan)[0],"room:entry")
        plan["views"]["room:entry"]["depends_on"]=["room:bed"]
        self.assertEqual(spatial.sequence(ctx,plan)[0],"room:bed")
        plan["views"]["room:bed"]["depends_on"]=["room:entry"]
        with self.assertRaises(ValueError):
            spatial.sequence(ctx,plan)

    def test_reverse_camera_sink_and_cooktop(self):
        sink=[.76,.62]
        stove=[.68,.79]
        self.assertEqual(spatial.projected_side([.68,.5],stove,sink,stove),"left")
        self.assertEqual(spatial.projected_side([.68,.91],stove,sink,stove),"right")
        with self.assertRaises(ValueError):
            spatial.projected_side([.68,.5],stove,[.68,.6],stove)

    def test_blank_frame_does_not_invent_visibility(self):
        f=self.f
        del f.plan["views"][ROOM]["frame"]
        self.save_plan()
        draft=f.raw("frame-template",view=ROOM)
        self.assertFalse(draft["dispatch"])
        self.assertEqual(draft["frame"]["rules"]["vis-object:a1"]["expect"],"")
        self.assertIn("blockers",f.raw("brief",view=ROOM))

    def test_doors_reject_conflicting_pass(self):
        f=self.f
        f.set_up_bird_doors()
        t=f.action("begin")
        req=f.make_candidate_request("birdseye",5,ticket=t)
        req["source_results"]={key:dict(result="pass",observed="door check "+key,box=PATCH,
                               leaf_state=t["door_states"][key.split(":")[1]]) for key in t["source_checks"]}
        req["source_results"]["door-display:D1"]["leaf_state"]="open"
        self.assertIn("门扇",str(f.raw("review",**req)))

    def test_reject_structure_without_fake_style(self):
        f=self.f
        req=f.make_candidate_request(ROOM,2,ticket=self.room())
        stage=f.raw("review",**req)
        self.assertEqual(stage["status"],"structure_passed")
        finding=dict(view=ROOM,sha256=req["sha256"],snapshot=f.action("brief")["snapshot"],
                     evidence="evidence/review.txt",reviewer="fixture",location="入户墙角",box=PATCH,
                     expected="右墙遮住岛台",observed="墙后吧椅完整露出")
        self.assertIn("blockers",f.raw("reject-view",**dict(finding,sha256="wrong")))
        self.assertEqual(f.raw("reject-view",**finding)["status"],"failed")
        self.assertIn("blockers",f.raw("style-review",**f.style_request(req,stage)))
        repair=f.raw("begin",view=ROOM)
        self.assertEqual(repair["round"],2)
        self.assertIn("墙后吧椅完整露出",repair["prompt"])

    def test_withdraw_bird_before_style(self):
        f=self.f
        req=f.make_candidate_request("birdseye",2)
        f.raw("review",**req)
        result=f.raw("flag-bird",sha256=req["sha256"],snapshot=f.action("brief")["snapshot"],
                     evidence="evidence/review.txt",reviewer="fixture",location="房门",box=PATCH,
                     expected="门扇关合",observed="门扇打开")
        self.assertEqual(result["status"],"baseline_withdrawn")
        self.assertIn("blockers",f.raw("preview"))
        self.assertEqual(f.raw("begin")["round"],2)

    def test_withdraw_while_style_unknown_and_no_copy(self):
        f=self.f
        req=f.make_candidate_request(ROOM,2,ticket=self.room())
        style=f.style_request(req,f.raw("review",**req))
        style["style_results"]["light"]["result"]="unknown"
        self.assertEqual(f.raw("style-review",**style)["status"],"style_unknown")
        f.f.write("evidence/repeat.txt",(f.root/style["proof"]).read_text())
        style["proof"]="evidence/repeat.txt"
        style["style_results"]["light"]["result"]="pass"
        self.assertIn("blockers",f.raw("style-review",**style))
        result=f.raw("reject-view",view=ROOM,sha256=req["sha256"],snapshot=f.action("brief")["snapshot"],
                     evidence="evidence/review.txt",reviewer="fixture",location="入户转角",box=PATCH,
                     expected="右墙连续",observed="岛台穿过实墙")
        self.assertEqual(result["status"],"failed")

    def bathroom(self,omit=None,guess=None):
        f=self.f
        path=f.root/"references/recognition/answers.json"
        ans=json.loads(path.read_text())
        room=ans["whole_house"]["rooms"]["r1"]
        room["use"]="次卫"
        src=f.root/"references/recognition/prediction.json"
        prediction=json.loads(src.read_text())
        prediction["objects"].append(dict(id="win",kind="window",page=1,xy=[.35,.1],wall_id="w1",sides=["r1","outside"],evidence="fixture side window"))
        src.write_text(json.dumps(prediction))
        ans["inventory_review"]["expected"]["window"]=["win"]
        ans["whole_house"]["members"]["win"]=["r1","outside"]
        f.plan["views"][ROOM]["frame"]["rules"]["object:win"]=dict(field="visibility",ref="object:win",expect="visible",basis="fixture right window")
        for role,desc in dict(access="图面上侧入口",basin="图面左侧一个台盆",toilet="中部一个马桶",
                             shower="图面右侧淋浴区",partition="淋浴区左界固定玻璃",window="图面右侧外墙一扇窗").items():
            if role==omit:
                continue
            room["anchors"][role]=dict(location="fixture page 1 "+role,expected=guess if role=="window" and guess else desc,status="drawing_clear")
            a=room["anchors"][role]
            if role in ("window","access","basin"):
                a.update(wall_id="w1",expected="墙段w1 "+a["expected"])
                if role in ("window","access"):
                    a["element"]="win" if role=="window" else "a1"
            else:
                a["placement"]="divider" if role=="partition" else "floor"
            key="anchor:r1:"+role
            f.plan["views"][ROOM]["frame"]["rules"][key]=dict(field="visibility",ref=key,expect="visible",basis="fixture "+role)
        path.write_text(json.dumps(ans))
        self.save_plan()

    def test_bathroom_inventory_before_bird(self):
        self.bathroom(omit="partition")
        self.assertIn("partition",str(self.f.raw("begin")))
        self.assertIn("blockers",self.f.raw("begin",view=ROOM))

    def test_no_guess_can_be_confirmed(self):
        self.bathroom(guess="按常规推断图面右侧有一扇窗")
        self.assertIn("须先核实",str(self.f.raw("begin")))

    def test_secondary_bath_does_not_accept_primary_and_conflict(self):
        self.bathroom()
        f=self.f
        ticket=self.room()
        req=f.make_candidate_request(ROOM,2,ticket=ticket)
        self.assertIn("blockers",f.raw("review",**dict(req,observed_room="other-bath")))
        bad=deepcopy(req)
        bad["layout_results"]["anchor:r1:window"]["observed"]="图面左侧一扇窗"
        self.assertIn("矛盾",str(f.raw("review",**bad)))
        bad["layout_results"]["anchor:r1:window"]["observed"]="图面右侧两扇窗"
        self.assertIn("数量",str(f.raw("review",**bad)))
        bad["layout_results"]["anchor:r1:window"].update(result="fail",box=PATCH)
        res=f.raw("review",**bad)
        self.assertEqual(res["status"],"failed")
        self.assertIn("anchor:r1:window",res["differences"])
        self.assertIn("两扇窗",f.raw("begin",view=ROOM)["prompt"])

    def test_wrong_wall_wrong_room(self):
        import quality
        fixture=dict(members={"W1":["R2"]},rooms={"R1":dict(use="客厅",anchors={
            "enclosure":dict(status="drawing_clear",expected="墙段W1界定入口",location="图1",wall_id="W1"),
            "furnishing":dict(status="drawing_clear",expected="沙发靠窗",location="图1右侧")})})
        with self.assertRaisesRegex(ValueError,"不属于本房间"):
            quality.room_anchors({}, {},fixture,{},"birdseye",[dict(id="W1",kind="wall")])

    def test_camera_observed_cannot_override_hidden(self):
        f=self.f
        rules=f.plan["views"][ROOM]["frame"]["rules"]
        rules["furniture:r1"].update(expect="blocked",by="object:w1")
        self.save_plan()
        req=f.make_candidate_request(ROOM,2,ticket=self.room())
        req["spatial_results"]["furniture:r1"].update(observed="全组吧椅清晰可见",result="pass")
        self.assertIn("遮挡结论与观察矛盾",str(f.raw("review",**req)))
        self.assertIn("blockers",f.raw("pack"))

    def test_no_hidden_room_shortcut(self):
        f=self.f
        for k,r in f.plan["views"][ROOM]["frame"]["rules"].items():
            if k.startswith("anchor:"):
                r["expect"]="outside"
        self.save_plan()
        self.assertIn("全部标为",str(f.raw("brief",view=ROOM)))

    def test_slot_claims(self):
        import quality
        for a,b in [("墙段W2窗","墙段W1窗"),("门扇关闭","门扇开启"),("图面右侧","图面左侧"),
                    ("四把餐椅","6把餐椅"),("玻璃固定","玻璃可开启")]:
            with self.assertRaisesRegex(ValueError,"矛盾"):
                quality.compare_claim(a,b,"entrance")
        quality.compare_claim("图面右侧","镜头左侧","counter-shot")

    def test_bathroom_different_wall_even_when_text_passes(self):
        self.bathroom()
        f=self.f
        req=f.make_candidate_request(ROOM,8,ticket=self.room())
        req["layout_results"]["anchor:r1:basin"]["binding"]="wall:w2"
        self.assertIn("实际所属墙",str(f.raw("review",**req)))

    def test_moved_window_before_render(self):
        self.bathroom()
        f=self.f
        path=f.root/"references/recognition/answers.json"
        ans=json.loads(path.read_text())
        ans["whole_house"]["rooms"]["r1"]["anchors"]["window"]["wall_id"]="w2"
        path.write_text(json.dumps(ans))
        f.refresh()
        self.assertIn("开口所属墙与原图不符",str(f.raw("begin")))
