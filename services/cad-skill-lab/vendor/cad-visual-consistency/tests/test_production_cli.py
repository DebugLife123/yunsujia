"""End-to-end local command contracts with synthetic source, images and human decisions."""
import concurrent.futures
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from zipfile import ZipFile

from PIL import Image
import test_recognition_guard as previous
from recognition_guard import signature


def sample_frame(bird=False):
    rules={"柱":dict(ref="object:w1",basis="首层入口无独立柱",field="exclude",expect="absent"),
           "同层":dict(ref="area:r1",basis="经确认通道与房间齐平",field="level",expect="flat")}
    if bird:
        return dict(rules=rules)
    for ref in ("object:r1","object:a1","object:w1","area:r1","furniture:r1","constraint:entry floor","anchor:r1:enclosure","anchor:r1:furnishing"):
        rules[ref]=dict(ref=ref,basis="test sheet 1 "+ref,field="visibility",expect="visible")
    return dict(eye=[.3,.9],aim=[.4,.1],room="r1",foreground="entry floor",middle="wall and sofa",background="outside opening",rules=rules)


class ProductionCLI(unittest.TestCase):
    def setUp(self):
        self.rec = previous.RecognitionGuardTests()
        self.rec.setUp()
        self.addCleanup(self.rec.doCleanups)
        self.f = self.rec.f
        self.p = self.rec.p
        self.root = self.f.root
        self.tool = previous.fixtures.tool
        self.cli = Path(os.environ.get("CAD_TEST_ENTRY",previous.fixtures.SCRIPT))
        self.p["requested_outputs"]["rooms"] = ["Living"]
        self.p.update(provider_review_required=True,structure_inventory=1)
        self.p["gates"]["rooms"].update(status="pass",evidence=["evidence/review.txt"])
        self.f.save(self.p)
        pred = json.loads((self.root/"references/recognition/prediction.json").read_text())
        pred["objects"].append(dict(id="w1",kind="wall",page=1,xy=[.1,.1],path=[[.1,.1],[.4,.1]],evidence="fixture"))
        self.f.write("references/recognition/prediction.json",json.dumps(pred))
        pred["objects"].append(dict(id="a1",kind="opening",page=1,xy=[.2,.1],wall_id="w1",sides=["r1","outside"],evidence="fixture open entry"))
        self.f.write("references/recognition/prediction.json",json.dumps(pred))
        ans = dict(inventory_review=dict(scope="whole_plan",reviewer="fixture",expected=dict(room=["r1"],wall=["w1"],door=[],window=[]),
                                         absence_evidence=dict(door="fixture",window="fixture")))
        ans["whole_house"]=dict(outline="fixture rectangle on sheet 1",members=dict(w1=["r1"],a1=["r1","outside"]),
            rooms=dict(r1=dict(use="Living",anchors={
                "enclosure":dict(location="fixture wall one",expected="wall on upper edge",status="drawing_clear"),
                "furnishing":dict(placement="freestanding",location="fixture sofa",expected="one sofa along upper wall",status="drawing_clear")},adjacent=["outside"],route=["a1"],fixed="fixture: none",furniture="P1 north sofa x1",
                               balcony="fixture: none",direction="sheet up")),
            constraints={"entry floor":{"status":"confirmed","room":"r1","location":"fixture floor diagram","expected":"CT02 300×300 拼花砖"}})
        self.f.write("references/recognition/answers.json",json.dumps(ans))
        self.plan = dict(schema_version=1,style="references/style.txt",views={},
                         approval=dict(provider="fixture",text="test only",evidence="evidence/scope.json"))
        for view,name in [("birdseye","全屋.png"),("room:Living","客厅.png")]:
            self.plan["views"][view]=dict(frame=sample_frame(view=="birdseye"),layout_rooms=["r1"],camera="fixture camera",objects="references/objects.json",filename=name)
        self.f.write("references/objects.json",json.dumps({"fixture":"one wall"}))
        self.f.write("references/production-plan.json",json.dumps(self.plan))
        self.plan_path = "references/production-plan.json"
        response = self.action("scope",source="inputs/fixture.pdf")
        proof = self.f.write("evidence/scope.json",json.dumps(dict(response,confirmed=True)))
        self.plan["approval"]["sha256"]=self.tool.digest_file(proof)
        self.f.write(self.plan_path,json.dumps(self.plan))
        self.refresh()
        h=self.tool.digest_file(self.root/"evidence/review.txt")
        self.f.write("state/private-channel.json",json.dumps(dict(schema_version=1,execution="local_free",channel="fixture",reviewer="fixture",
            hidden={s:dict(file="evidence/review.txt",sha256=h) for s in ("chat","previews","notifications","downloads")})))

    def refresh(self):
        self.tool.snapshot(self.root)
        self.p=self.f.project()
        for gate in ("intake","capabilities"):
            self.p["gates"][gate].update(status="pass",evidence=["evidence/review.txt"])
        self.f.save(self.p)
        basis=self.rec.data["basis"]
        for k in ("prediction","answers"):
            basis[k]["sha256"]=self.tool.digest_file(self.root/basis[k]["path"])
        basis["snapshot_id"]=self.tool.current_manifest(self.root,self.p)["snapshot_id"]
        self.rec.sign()
        self.rec.save()
        self.audit()

    def audit(self):
        draft=self.action("audit-template")
        if "audit" not in draft:
            return draft
        review=draft["audit"]
        pred=json.loads((self.root/self.rec.data["basis"]["prediction"]["path"]).read_text())
        for o in pred["objects"]:
            review["census"][o["kind"]].append(o["id"])
        review["reviewer"]="reviewer-test"
        for k,v in review["items"].items():
            if "route" in v: v["route"]=["a1"]
            v.update(source=pred["source_path"],location="page 1 "+k,status="drawing_clear",
                     value=draft["layout_checks"][k]["expected"] if k.startswith("anchor:") else "fact "+k,reverse="reverse read "+k)
        self.audit_record=review
        return self.action("audit",audit=review)

    def command(self,*args):
        r=subprocess.run([sys.executable,"-B",self.cli,*args],capture_output=True,text=True)
        self.assertIn(r.returncode,[0,2],r.stdout+r.stderr)
        return json.loads(r.stdout)

    def style_request(self,req,stage):
        self.f.write("evidence/style-"+req["ticket"]+".txt","independent surface review "+req["ticket"])
        return dict(view=req.get("view","birdseye"),ticket=req["ticket"],sha256=req["sha256"],
                    proof="evidence/style-"+req["ticket"]+".txt",reviewer="style fixture",structure_receipt=stage["structure_receipt"],
                    style_results={k:dict(result="pass",observed="fixture style observation "+k)
                                   for k in ("material","color","light","details")})

    def action(self,act,**req):
        stage=self.raw(act,**req)
        if act=="review" and stage.get("status")=="structure_passed":
            return self.raw("style-review",**self.style_request(req,stage))
        return stage

    def raw(self,act,**req):
        if act=="begin" and req.get("view","birdseye")!="birdseye" and "room_card" not in req:
            rules=self.plan["views"][req["view"]]["frame"]["rules"]
            vis=rules.get("furniture:r1",{})
            req["room_card"]=dict(cad_box=[.05,.05,.95,.95],bird_box=[.1,.1,.9,.9],
                scale="square salon",boundary="one return by window",
                items={"furniture:r1":[dict(name="sofa",count=1,position="upper wall",facing="entry",
                        pose=dict(wall="object:w1",direction="toward",target="object:a1",
                                  relation="against",relative_to="object:w1"),
                        appearance="ivory curved",visibility=vis.get("expect","visible"),by=vis.get("by"))]})
        from uuid import uuid4
        path="state/request-"+uuid4().hex+".json"
        self.f.write(path,json.dumps(req))
        return self.command("production",self.root,act,"--request",path)

    def make_candidate_request(self,view,gray,verdict="pass",ticket=None, size=None):
        ticket=ticket or self.action("begin",view=view)
        self.assertIn("inputs",ticket,ticket)
        fn="state/private-candidates/"+ticket["ticket"]+".png"
        w,h = size or getattr(self,"fixture_sizes",{}).get(view,(1672,941))
        buf=io.BytesIO()
        image=Image.new("L",(w,h),180)
        image.paste(gray,(w//4,h//4,w//2,h//2))
        image.save(buf,format="PNG")
        p=self.f.write(fn,buf.getvalue())
        req=dict(view=view,ticket=ticket["ticket"],channel="fixture",actual_inputs=ticket["inputs"],
                 file=fn,sha256=self.tool.digest_file(p),generation_id=ticket["ticket"],reviewer="fixture",
                 proof="evidence/review.txt",notes="fixture wall or approved outline",action_taken="fixture edit or initial render",
                 local="pass",scene=verdict,related="pass")
        req.update(self.review_fields(ticket))
        if "reference_images" in ticket:
            req.update(actual_reference_images=ticket["reference_images"],room_results={
                k:dict(observed="read independently "+k,result="pass",box=[0,0,.4,.5],
                       count=1,visibility=ticket["room_card"]["items"]["furniture:r1"][0]["visibility"])
                for k in ticket["room_checks"]})
            for ref,items in ticket["room_card"]["items"].items():
                for item in items:
                    result=req["room_results"][ref+"/"+item["name"]]
                    result.update(visibility=item["visibility"],by=item.get("by"))
                    if item["visibility"] in ("visible","partial"):
                        result["pose"]=dict(item["pose"])
        if verdict=="pass": req["review_details"]={}
        return req

    def review_fields(self,ticket):
        spatial={k:dict(actual=r["expect"],observed="spot check "+k,box=[0,0,.25,.25],
                        **{name:r[name] for name in ("by","exposed") if name in r})
                 for k,r in ticket["frame"]["rules"].items()}
        repair={k:dict(result="pass",observed="verified "+k) for k in ("modified","boundary","whole","related")}
        return dict(observed_room=ticket["target_room"],actual_prompt=ticket["prompt"],spatial_results=spatial,repair_review=repair,layout_results={k:dict(observed="fixture visual check "+k,binding=ticket["layout_checks"][k].get("binding"),value=ticket["layout_checks"][k]["expected"] if k.startswith("anchor:") else "fact "+k,route=["a1"],box=[.2,.2,.55,.55],result="pass")
                    for k in ticket["layout_checks"]},review_details=dict(scene=dict(location="fixture frame",observed="fixture scene discrepancy",box=[.2,.2,.55,.55])))

    def candidate(self,view,gray,verdict="pass",ticket=None, size=None):
        req=self.make_candidate_request(view,gray,verdict,ticket,size)
        result=self.action("review",**req)
        self.assertIn("status",result,result)
        return result,req

    def approve(self):
        preview=self.action("preview")
        return self.action("approve-bird",sha256=preview["sha256"],snapshot=preview["snapshot"],
                           provider="fixture",text="approved fixture",evidence="evidence/review.txt")

    def prepare_source_review(self, source_name, source_bytes, candidate_bytes, checks):
        source = "inputs/"+source_name
        source_path = self.f.write(source,source_bytes)
        pred_path = self.rec.data["basis"]["prediction"]["path"]
        pred = json.loads((self.root/pred_path).read_text())
        pred.update(source_path=source,source_sha256=self.tool.digest_file(source_path))
        self.f.write(pred_path,json.dumps(pred))
        with Image.open(io.BytesIO(candidate_bytes)) as im:
            size = list(im.size)
        self.p["output_formats"] = {"birdseye":{"pixels":size}}
        self.f.save(self.p)
        self.plan["views"]["birdseye"]["source_checks"] = checks
        self.f.write(self.plan_path,json.dumps(self.plan))
        scope = self.action("scope",source=source)
        proof = self.f.write("evidence/scope.json",json.dumps(dict(scope,confirmed=True)))
        self.plan["approval"]["sha256"] = self.tool.digest_file(proof)
        self.f.write(self.plan_path,json.dumps(self.plan))
        self.refresh()
        ticket = self.action("begin")
        self.assertEqual(ticket["source_checks"],checks)
        self.assertIn(source,ticket["inputs"])
        candidate = "state/private-candidates/test.png"
        path = self.f.write(candidate,candidate_bytes)
        return dict(**self.review_fields(ticket),view="birdseye",ticket=ticket["ticket"],channel="fixture",actual_inputs=ticket["inputs"],
                    file=candidate,sha256=self.tool.digest_file(path),generation_id="fixture",reviewer="fixture",
                    proof="evidence/review.txt",notes="object check replay",action_taken="local replay",
                    local="pass",scene="pass",related="pass")

    def test_declared_local_check_cannot_be_omitted_or_overruled(self):
        data = previous.fixtures.png(150,100,gray=7)
        im=Image.new("L",(150,100),1)
        im.putpixel((25,35),254)
        buf=io.BytesIO()
        im.save(buf,format="PNG")
        req = self.prepare_source_review("plan.png",data,buf.getvalue(),{"access":"Plan: verify entry wall"})
        self.assertIn("blockers",self.action("review",**req))
        req["source_results"] = {"access":{"observed":"wrong wall","result":"fail","box":[.2,.2,.55,.55]}}
        self.assertEqual(self.action("review",**req)["status"],"failed")
        self.assertIn("blockers",self.action("preview"))

    def set_up_bird_doors(self, exceptions=None):
        pred_path = self.rec.data["basis"]["prediction"]["path"]
        pred = json.loads((self.root/pred_path).read_text())
        for key, x in [("D1",.14),("D2",.24),("P1",.35)]:
            obj = dict(id=key,kind="door",has_leaf=True,page=1,xy=[x,.1],wall_id="w1",sides=["r1","outside"],evidence="fixture")
            if key == "P1":
                obj["has_leaf"] = False
            pred["objects"].append(obj)
        self.f.write(pred_path,json.dumps(pred))
        ans_path = self.rec.data["basis"]["answers"]["path"]
        ans = json.loads((self.root/ans_path).read_text())
        ans["whole_house"]["members"].update({k:["r1","outside"] for k in ("D1","D2","P1")})
        ans["inventory_review"]["expected"]["door"] = ["D1","D2","P1"]
        self.f.write(ans_path,json.dumps(ans))
        if exceptions is not None:
            self.plan["views"]["birdseye"]["open_doors"] = exceptions
        self.f.write(self.plan_path,json.dumps(self.plan))
        scope = self.action("scope",source="inputs/fixture.pdf")
        proof = self.f.write("evidence/scope.json",json.dumps(dict(scope,confirmed=True)))
        self.plan["approval"]["sha256"] = self.tool.digest_file(proof)
        self.f.write(self.plan_path,json.dumps(self.plan))
        self.refresh()

    def test_bird_doors_default_closed_and_leafless_open(self):
        self.set_up_bird_doors()
        ticket = self.action("begin")
        self.assertEqual(ticket["door_display"]["open_doors"],{})
        self.assertEqual(ticket["door_display"]["default"],"closed")
        for key in ["D1","D2"]:
            self.assertIn("门扇关闭",ticket["source_checks"]["door-display:"+key])
        self.assertIn("保留无门扇敞口",ticket["source_checks"]["door-display:P1"])

    def test_only_requested_door_opens_and_wrong_state_blocks(self):
        self.set_up_bird_doors({"D2":"fixture customer asks to open D2"})
        ticket = self.action("begin")
        checks = ticket["source_checks"]
        self.assertIn("门扇关闭",checks["door-display:D1"])
        self.assertIn("按客户明确要求开启",checks["door-display:D2"])
        req = self.make_candidate_request("birdseye",3,ticket=ticket)
        self.assertIn("blockers",self.action("review",**req))
        req["source_results"] = {key:{"result":"pass","observed":"door observation "+key,"leaf_state":{"D1":"closed","D2":"open","P1":"leafless"}[key.split(":")[1]],"box":[.2,.2,.55,.55]} for key,target in checks.items()}
        req["source_results"]["door-display:D1"] = {"result":"fail","observed":"D1 open despite closed default","box":[.2,.2,.55,.55]}
        self.assertEqual(self.action("review",**req)["status"],"failed")
        self.assertIn("blockers",self.action("preview"))
        repair = self.action("begin")
        self.assertEqual(repair["door_display"],ticket["door_display"])
        req = self.make_candidate_request("birdseye",4,ticket=repair)
        req["source_results"] = {key:{"result":"pass","observed":"door observation "+key,"leaf_state":{"D1":"closed","D2":"open","P1":"leafless"}[key.split(":")[1]],"box":[.2,.2,.55,.55]} for key,target in checks.items()}
        self.assertEqual(self.action("review",**req)["status"],"passed")
        self.approve()
        self.assertNotIn("door_display",self.action("begin",view="room:Living"))

    def test_exception_cannot_add_a_door_to_a_passage(self):
        self.set_up_bird_doors({"P1":"fixture request"})
        self.assertIn("leafless",str(self.action("begin")["blockers"]))

    def report_conflict(self, preview):
        request = dict(sha256=preview["sha256"], snapshot=preview["snapshot"], reviewer="fixture",
                       box=[.2,.2,.55,.55],location="bedroom balcony access", expected="enter from balcony",
                       observed="entry on another wall", evidence="evidence/conflict.txt")
        self.f.write(request["evidence"], "synthetic comparison, same source and candidate")
        return request

    def test_withdraw_baseline_blocks_room_until_reapproval(self):
        self.candidate("birdseye", 1)
        self.approve()
        self.candidate("room:Living", 2)
        preview = self.action("preview")
        issue = self.report_conflict(preview)
        self.assertIn("blockers",self.action("flag-bird",**dict(issue,sha256="0"*64)))
        self.assertIn("blockers",self.action("flag-bird",**dict(issue,observed="")))
        self.assertEqual(self.action("flag-bird",**issue)["status"],"baseline_withdrawn")
        self.assertTrue(self.action("flag-bird",**issue)["replayed"])
        for action in ("preview","pack","release-check"):
            self.assertIn("blockers", self.action(action))
        self.assertIn("blockers", self.action("begin",view="room:Living"))
        repair = self.action("begin")
        self.assertEqual(repair["action"],"repair_visible_draft")
        self.assertIn(issue["evidence"],repair["inputs"])
        self.assertEqual(repair["baseline_conflict"]["expected"],issue["expected"])
        self.candidate("birdseye", 3, ticket=repair)
        self.assertIn("blockers", self.action("begin",view="room:Living"))
        self.approve()
        replacement = self.action("begin",view="room:Living")
        self.assertTrue(replacement["dispatch"])
        self.assertNotIn(preview["review_file"], replacement["inputs"])
        self.assertIn(self.action("preview")["review_file"], replacement["inputs"])
        self.candidate("room:Living", 4, ticket=replacement)

    def test_withdraw_while_room_call_is_pending(self):
        self.candidate("birdseye", 1)
        self.approve()
        pending = self.action("begin",view="room:Living")
        self.action("flag-bird",**self.report_conflict(self.action("preview")))
        self.candidate("birdseye", 2)
        self.approve()
        result = self.action("review",view="room:Living",ticket=pending["ticket"])
        self.assertIn("Superseded",str(result["blockers"]))
        self.assertFalse(self.action("begin",view="room:Living")["dispatch"])
        self.action("reconcile",view="room:Living",ticket=pending["ticket"],outcome="quarantined",
                    reviewer="fixture",notes="old input isolated",evidence="evidence/review.txt")
        self.assertTrue(self.action("begin",view="room:Living")["dispatch"])

    def test_first_second_third_round_and_delivery(self):
        self.exercise_delivery()

    def exercise_delivery(self):
        issue = dict(id="opening", status="conflict", severity="critical", page=1,
                     location="平面图客厅电视墙", observation="洞口", reason="平立面不一致")
        self.rec.data["issues"] = [issue]
        self.rec.sign()
        self.rec.save()
        def question_cards():
            return self.command("provider-questions", self.root, "--cards", "--stage", "birdseye")
        card = question_cards()
        position = card["cards"][0]["positions"][0]
        self.assertEqual(position["options"][-1], position["free_text_option"])
        self.assertEqual(position["options"][0], position["recommended_option"])
        self.assertIn("blockers", self.action("begin"))
        path = self.root/self.rec.data["basis"]["answers"]["path"]
        answers = json.loads(path.read_text())
        answers["card_replies"] = [dict(card["basis"], status="confirmed", provider_ref="fixture",
            meaning="保留敞口", basis="fixture provider decision",
            members=[{k:position[k] for k in ("issue_id","anchor")}])]
        path.write_text(json.dumps(answers))
        self.refresh()
        self.assertEqual(question_cards()["cards"],[])
        self.assertEqual(question_cards()["awaiting_review"],["opening"])
        self.assertIn("blockers",self.action("begin"))
        issue.update(status="resolved", reviewer="fixture", evidence=["evidence/review.txt"])
        self.rec.sign()
        self.rec.save()
        self.audit()
        self.assertEqual(question_cards()["awaiting_review"],[])
        self.assertIn("blockers",self.action("begin",view="room:Living"))
        _,bird=self.candidate("birdseye",4)
        self.approve()
        self.candidate("room:Living",5,"fail")
        self.assertIn("blockers",self.action("pack"))
        _,room=self.candidate("room:Living",6)
        self.assertTrue(self.action("review",**room)["replayed"])
        p=self.f.project()
        bird_record=p["outputs"][0]
        bpath=self.f.write("outputs/birdseye/pass.png",(self.root/bird["file"]).read_bytes())
        bird_record.update(status="pass",file="outputs/birdseye/pass.png",sha256=self.tool.digest_file(bpath))
        bird_record["based_on"]["snapshot_id"]=self.rec.data["basis"]["snapshot_id"]
        self.f.write("outputs/rooms/pass.png",(self.root/room["file"]).read_bytes())
        p["outputs"].append(dict(bird_record,id="living",kind="room",target="Living",file="outputs/rooms/pass.png",
            sha256=room["sha256"],depends_on_outputs=["bird-1"],dependency_hashes={"bird-1":bird["sha256"]},
            based_on=dict(bird_record["based_on"],birdseye_id="bird-1")))
        for gate in ("intake","capabilities","birdseye","rooms","final"):
            p["gates"][gate].update(status="pass",evidence=["evidence/review.txt"])
        p["gates"]["panoramas"].update(status="not_required",evidence=[])
        self.f.save(p)
        qa=self.tool.read_json(self.root,"state/qa.json")
        for q in qa["checks"]:
            q.update(output_sha256=bird["sha256"],snapshot_id=self.rec.data["basis"]["snapshot_id"])
        self.tool.atomic_json(self.root,"state/qa.json",qa)
        self.f.add_output_qa("living")
        package=self.action("pack")
        self.assertIn("overview",package,package)
        approval=dict(package,reviewer="fixture",room_mapping_review="fixture mapping checked",evidence="evidence/review.txt")
        self.assertEqual(self.action("release-check",**approval)["status"],"eligible_for_delivery")
        with ZipFile(self.root/package["archive"],"w") as z:
            z.write(self.root/room["file"],"全屋.png")
            z.write(self.root/bird["file"],"客厅.png")
        self.assertIn("wrong source",str(self.action("release-check",**approval)))
        extra=io.BytesIO()
        with Image.open(self.root/bird["file"]) as im:
            im.save(extra,format="PNG",compress_level=1)
        with ZipFile(self.root/package["archive"],"w") as z:
            z.write(self.root/bird["file"],"全屋.png")
            z.writestr("客厅.png",extra.getvalue())
        self.assertIn("same pixels",str(self.action("release-check",**approval)))

    def test_fourth_failure_fifth_blocked_across_processes(self):
        for index in range(1,5):
            result,req=self.candidate("birdseye",index,"fail")
            self.assertEqual(result["round"],index)
            self.assertIn("blockers",self.action("preview"))
        self.assertEqual(result["status"],"QA_REVIEW_REQUIRED")
        self.assertIn("QA_REVIEW_REQUIRED",str(self.action("begin")))
        self.assertIn("blockers",self.action("begin",view="room:Living"))

    def test_third_pass_and_stale_bird_blocks_room(self):
        self.candidate("birdseye",1,"fail")
        self.candidate("birdseye",2,"fail")
        result,req=self.candidate("birdseye",3)
        self.assertEqual(result["round"],3)
        self.approve()
        self.f.write(req["file"],previous.fixtures.png(gray=7))
        self.assertIn("blockers",self.action("begin",view="room:Living"))

    def test_concurrent_begin_only_one_dispatch_and_wrong_references_block(self):
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            a,b=list(pool.map(lambda _:self.action("begin"),range(2)))
        self.assertEqual(a["ticket"],b["ticket"])
        self.assertEqual(sum(x["dispatch"] for x in (a,b)),1)
        r=self.action("review",ticket=a["ticket"],actual_inputs={},channel="fixture")
        self.assertIn("inputs",str(r))
        self.assertFalse(self.action("begin")["dispatch"])

    def test_mixed_bird_only_repairs_proven_boxes(self):
        req=self.make_candidate_request('birdseye',1,'unknown')
        req['layout_results']['outline']=dict(result='fail',observed='fixture exterior projection',box=[.1,.1,.2,.2])
        prior=self.action('review',**req)
        self.assertEqual(prior['status'],'unknown',prior)
        self.assertIn('blockers',self.action('preview'))
        job=self.action('begin')
        self.assertTrue(job.get('dispatch'),job)
        self.assertEqual(job['protection']['edit_boxes'],[[.1,.1,.2,.2]])
        self.assertFalse(self.action('begin')['dispatch'])

    def test_unknown_review_still_blocks_without_channel_file(self):
        result,req=self.candidate("birdseye",1,"unknown")
        self.assertEqual(result["status"],"unknown")
        self.assertIn("blockers",self.action("begin"))
        (self.root/"state/private-channel.json").unlink()
        self.assertIn("Source or review evidence required",str(self.action("begin")))

    def test_question_visibility_and_later_stage(self):
        self.rec.data["issues"]=[dict(id="ceiling",status="unknown",severity="noncritical",required_for=["room:Living"],
            defer_reason="invisible in birdseye",location="第1页客厅",observation="吊顶",reason="符号冲突",options=["平顶","局部跌级"])]
        self.rec.sign(); self.rec.save()
        self.audit()
        def cards(stage):
            return self.command("provider-questions",self.root,"--cards","--stage",stage)
        self.assertEqual(cards("birdseye")["cards"],[])
        self.assertEqual(cards("birdseye")["deferred"],["ceiling"])
        self.assertEqual(len(cards("room:Living")["cards"]),1)
        self.assertIn("ticket",self.action("begin"))
        self.assertIn("blockers",self.action("begin",view="room:Living"))


    def test_optional_detail_is_specific_to_its_view(self):
        self.p["requested_outputs"]["rooms"].append("Bedroom")
        self.f.save(self.p)
        living = "references/living-tv-wall.png"
        bedroom = "references/bedroom-window-section.png"
        for path, gray in [(living, 10), (bedroom, 20)]:
            self.f.write(path, previous.fixtures.png(60, 40, gray=gray))
        self.plan["views"]["room:Living"]["same_version_sources"] = [living]
        self.plan["views"]["room:Bedroom"] = dict(frame=sample_frame(),layout_rooms=["r1"],camera="window wall", objects="references/objects.json",
                                                   filename="Bedroom.png", same_version_sources=[bedroom])
        self.f.write(self.plan_path, json.dumps(self.plan))
        scope = self.action("scope", source="inputs/fixture.pdf")
        proof = self.f.write("evidence/scope.json", json.dumps(dict(scope, confirmed=True)))
        self.plan["approval"]["sha256"] = self.tool.digest_file(proof)
        self.f.write(self.plan_path, json.dumps(self.plan))
        self.refresh()
        _, bird = self.candidate("birdseye", 3)
        self.assertFalse({living, bedroom}.intersection(bird["actual_inputs"]))
        self.approve()
        for view, expected in [("room:Living", living), ("room:Bedroom", bedroom)]:
            ticket=self.action("begin",view=view)
            inputs=ticket["inputs"]
            if view=="room:Living":
                self.assertIn("blockers",self.action("begin",view="room:Bedroom"))
                self.candidate(view,11,ticket=ticket)
            self.assertEqual({living, bedroom}.intersection(inputs), {expected})
            self.assertIn("inputs/fixture.pdf", inputs)
            self.assertIn(bird["file"], inputs)

    def test_undispatched_ticket_does_not_use_repair_budget(self):
        first = self.action("begin")
        self.action("reconcile", ticket=first["ticket"], outcome="never_dispatched",
                    reviewer="fixture", notes="confirmed not submitted", evidence="evidence/review.txt")
        second = self.action("begin")
        self.assertEqual((second["round"],second["action"]), (1,"generate_visible_draft"))
        self.assertNotEqual(first["ticket"],second["ticket"])
        self.candidate("birdseye",1,"fail",ticket=second)
        self.candidate("birdseye",2,"fail")
        self.assertEqual(self.candidate("birdseye",3)[0]["status"],"passed")

    def test_changed_recognition_can_replace_stale_pass(self):
        self.candidate("birdseye",1)
        self.rec.data["issues"].append(dict(id="wall-note", status="resolved", resolution="drawing_clear",
            severity="noncritical",location="wall", reviewer="fixture", evidence=["evidence/review.txt"]))
        self.rec.sign()
        self.rec.save()
        self.assertIn("blockers",self.action("preview"))
        self.assertIn("blockers",self.action("begin"))
        self.audit()
        result = self.action("begin")
        self.assertEqual(result.get("action"),"generate_visible_draft", result)

    def test_explicit_4k_is_bound_to_approval_and_blocks_small_candidate(self):
        old_scope = self.action("scope",source="inputs/fixture.pdf")
        self.p["resolution_mode"] = "4k"
        self.f.save(self.p)
        scope = self.action("scope",source="inputs/fixture.pdf")
        self.assertNotEqual(old_scope["scope_sha256"],scope["scope_sha256"])
        self.refresh()
        self.assertIn("blockers",self.action("begin"))
        proof=self.f.write("evidence/scope.json",json.dumps(dict(scope,confirmed=True)))
        self.plan["approval"]["sha256"]=self.tool.digest_file(proof)
        self.f.write(self.plan_path,json.dumps(self.plan))
        self.refresh()
        result,_=self.candidate("birdseye",1)
        self.assertEqual(result["status"],"failed")
        self.assertIn("3840",result["pixel_issue"])
        self.assertIn("blockers",self.action("preview"))

    def confirm_format(self, formats):
        self.p["output_formats"] = formats
        self.f.save(self.p)
        scope = self.action("scope",source="inputs/fixture.pdf")
        proof = self.f.write("evidence/scope.json",json.dumps(dict(scope,confirmed=True)))
        self.plan["approval"]["sha256"] = self.tool.digest_file(proof)
        self.f.write(self.plan_path,json.dumps(self.plan))
        self.refresh()

    def test_custom_frame_through_review_and_release(self):
        self.confirm_format({"standard":{"ratio":[9,16]}, "room:Living":{"pixels":[512,512]}})
        self.fixture_sizes = {"birdseye":(540,960),"room:Living":(512,512)}
        self.exercise_delivery()

    def test_custom_dispatch_wrong_dimensions_and_conflicting_request(self):
        self.confirm_format({"standard":{"ratio":[9,16],"pixels":[540,960]}})
        ticket = self.action("begin")
        self.assertEqual(ticket["output_format"], {"ratio":[9,16],"pixels":[540,960]})
        result,_ = self.candidate("birdseye",2,ticket=ticket,size=(1080,1920))
        self.assertEqual(result["status"],"failed")
        self.p["output_formats"]["standard"]["ratio"] = [1,1]
        self.f.save(self.p)
        self.assertIn("conflicts",str(self.action("scope",source="inputs/fixture.pdf")))

    def test_custom_panoramic_size_and_true_panorama_ratio(self):
        self.confirm_format({"panorama":{"pixels":[3000,1500]}})
        self.assertIn("ticket", self.action("begin"))
        self.p["output_formats"] = {"panorama":{"pixels":[1920,1080]}}
        self.f.save(self.p)
        self.assertIn("2:1",str(self.action("scope",source="inputs/fixture.pdf")))
