import base64,io,json,os,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch,Mock
from PIL import Image
import test_production_cli as cli
import relay,portable
from project_tool import read_json,atomic_json,digest_file,current_manifest

def picture(value):
    im=Image.new("RGB",(1536,864),"white")
    im.paste((value,2,3),(10,10,400,300))
    out=io.BytesIO()
    im.save(out,format="PNG")
    return out.getvalue()

class Portability(unittest.TestCase):
    def test_win_byte_lock_and_exception_release(self):
        m=Mock(LK_LOCK=1,LK_UNLCK=0)
        with tempfile.TemporaryDirectory() as tmp:
            name=Path(tmp)/"中文 项目.lock"
            with patch.dict(sys.modules,msvcrt=m),patch.object(portable,"os",Mock(name="win")):
                portable.os.name="nt"
                with self.assertRaisesRegex(ValueError,"stop"):
                    with portable.exclusive(name):
                        raise ValueError("stop")
            self.assertEqual([c.args[1:] for c in m.locking.call_args_list],[(1,1),(0,1)])

    def test_multipart_transport_no_redirect_no_url_download(self):
        data=picture(42)
        body,mime=relay.multipart("test","中文机位","1536x864",[data,data])
        self.assertEqual(body.count(b'name="image[]"'),2)
        with patch.object(relay.http.client,"HTTPSConnection") as client:
            response=client.return_value.getresponse.return_value
            def dispatch():
                return relay.send("https://fixture.invalid/v1","fake",body,mime)
            response.status=307
            with self.assertRaises(ValueError):dispatch()
            response.status=200
            response.read.return_value=b'{"data":[{"url":"http://fixture.invalid/foo"}]}'
            with self.assertRaises(ValueError):dispatch()
            response.read.return_value=json.dumps({"data":[{"b64_json":base64.b64encode(data).decode()}]}).encode()
            self.assertEqual(dispatch(),data)
            self.assertEqual(client.return_value.request.call_args.args[:2],("POST","/v1/images/edits"))
    def test_endpoint_constraints(self):
        for bad in ["http://fixture.invalid/v1","https://me:pw@fixture.invalid","https://fixture.invalid/v1?token=x"]:
            with patch.dict(os.environ,CAD_IMAGE_BASE_URL=bad,CAD_IMAGE_MODEL="x"),self.assertRaises(ValueError):
                relay.settings()
    def test_pdf_ocr_portable(self):
        import local_pdf_review as pdf
        with tempfile.TemporaryDirectory() as tmp,patch.object(pdf,"recognize",return_value=[]) as ocr:
            src=Path(tmp)/"单页 图纸.pdf"
            Image.new("L",(60,90),"white").save(src)
            report=pdf.read_page(src,Path(tmp)/"读取",None,90)
            self.assertEqual(ocr.call_count,9)
            self.assertEqual(report["review_pixels"][0],4600)

class Relay(unittest.TestCase):
    def setUp(self):
        env=patch.dict(os.environ,CAD_IMAGE_API_KEY="fake-key-local-only",CAD_IMAGE_MODEL="fixture",
                       CAD_IMAGE_BASE_URL="https://fixture.invalid/v1",CAD_IMAGE_SIZE="1536x864")
        env.start()
        self.addCleanup(env.stop)
        self.f=f=cli.ProductionCLI()
        f.setUp()
        self.addCleanup(f.doCleanups)
        self.root=f.root
        c=read_json(f.root,"state/private-channel.json")
        c.update(channel="relay",execution="relay")
        atomic_json(f.root,"state/private-channel.json",c)
        p=f.f.project()
        p["authorization"].update(external_upload_approved=True,approval_evidence="evidence/review.txt",
            approval_sha256=digest_file(f.root/"evidence/review.txt"),snapshot=current_manifest(f.root,p)["snapshot_id"],
            service=relay.settings()[0],model="fixture",max_paid_calls=2,max_paid_cost=.6,
            call_cost_ceiling=.3,currency="USD")
        f.f.save(p)

    def test_scoped_relay_without_price_or_surface_checks(self):
        root=self.root
        (root/"state/private-channel.json").unlink()
        atomic_json(root,"state/channel.json",{"schema_version":1,"execution":"relay","channel":"relay"})
        p=self.f.f.project()
        for k in ("max_paid_calls","max_paid_cost","call_cost_ceiling","currency"):
            del p["authorization"][k]
        self.f.f.save(p)
        t=self.f.raw("begin")
        self.assertTrue(t.get("dispatch"),t)
        with patch.dict(os.environ,CAD_IMAGE_MODEL="not-authorized"), patch.object(relay,"send") as send:
            with self.assertRaises(ValueError): relay.render(root,t["ticket"])
            send.assert_not_called()
        with patch.object(relay,"send",return_value=picture(0)) as send:
            self.assertEqual(relay.render(root,t["ticket"])["next"],"review")
            self.assertEqual(send.call_count,1)

    def test_private_dispatch_and_room_review(self):
        f=self.f
        for i,view in enumerate(["birdseye","room:Living"]):
            t=f.raw("begin",view=view)
            self.assertTrue(t.get("dispatch"),t)
            with patch.object(relay,"send",return_value=picture(i)) as transport:
                result=relay.render(self.root,t["ticket"])
                self.assertEqual(transport.call_args.args[2].count(b'name="image[]"'),[1,4][i])
                with self.assertRaises(ValueError):
                    relay.render(self.root,t["ticket"])
                self.assertEqual(transport.call_count,1)
            result.pop("next")
            if i:
                req=f.make_candidate_request(view,13,ticket=t)
            else:
                req=dict(f.review_fields(t),proof="evidence/review.txt",reviewer="fixture",notes="fixture wall",
                         action_taken="fixture",local="pass",scene="pass",related="pass",review_details={})
            req.update(result)
            self.assertIn("blockers",f.raw("review",**dict(req,generation_id="wrong")))
            stage=f.action("review",**req)
            self.assertEqual(stage.get("status"),"passed",stage)
            if not i:f.approve()
        self.assertEqual(f.f.project()["authorization"]["paid_cost_used"],.6)
        self.assertNotIn("fake-key-local-only",(self.root/relay.LEDGER).read_text())
    def test_withdraw_and_budget(self):
        f=self.f
        p=f.f.project()
        p["authorization"]["max_paid_cost"]=.1
        f.f.save(p)
        self.assertIn("blockers",f.raw("begin"))
        p["authorization"]["max_paid_cost"]=1
        f.f.save(p)
        t=f.raw("begin")
        p["authorization"]["external_upload_approved"]=False
        f.f.save(p)
        with patch.object(relay,"send") as send,self.assertRaises(ValueError):
            relay.render(self.root,t["ticket"])
        send.assert_not_called()
    def test_timeout_is_not_retried(self):
        ticket=self.f.raw("begin")["ticket"]
        with patch.object(relay,"send",side_effect=TimeoutError) as send:
            with self.assertRaises(TimeoutError):relay.render(self.root,ticket)
            with self.assertRaises(ValueError):relay.render(self.root,ticket)
            self.assertEqual(send.call_count,1)
        self.assertEqual(self.f.f.project()["authorization"]["paid_calls_used"],1)
