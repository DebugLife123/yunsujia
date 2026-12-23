"""Opt-in, private, one-shot Images Edits transport. Review stays in production."""
import argparse, base64, hashlib, http.client, io, json, math, os, re, sys, uuid
from urllib.parse import urlsplit
from pathlib import Path
from decimal import Decimal
from PIL import Image
from portable import exclusive
from project_tool import root_path, safe, read_json, atomic_json, digest_file, current_manifest, now, size_issue, local_run_receipt
from recognition_guard import signature
import layout_brief

LEDGER="state/production-ledger.json"
PROJECT="state/project.json"
LIMIT=64*1024*1024

def need(cond,text):
    if not cond:
        raise ValueError(text)

def settings():
    url=os.environ.get("CAD_IMAGE_BASE_URL","").rstrip("/")
    model=os.environ.get("CAD_IMAGE_MODEL","")
    u=urlsplit(url)
    need(u.scheme=="https" and u.hostname and not u.username and not u.password and
         not u.query and not u.fragment and re.fullmatch(r"https://[A-Za-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9_./-]+)?",url)
         and ".." not in url and u.port!=0,"设置 CAD_IMAGE_BASE_URL 为可信 HTTPS 地址，含版本路径")
    need(re.fullmatch(r"[a-zA-Z0-9_./:-]{1,128}",model),"设置 CAD_IMAGE_MODEL")
    return url,model

def key():
    token=os.environ.get("CAD_IMAGE_API_KEY","")
    if not token and sys.stdin.isatty():
        from getpass import getpass
        token=getpass("CAD 图片接口密钥（仅本次进程，输入不回显） ")
    need(token and token.isascii() and token.isprintable() and " " not in token,
         "缺少有效 CAD_IMAGE_API_KEY，禁止在聊天或项目记录中填写密钥")
    return token

def authorize(root,p):
    a=p["authorization"]
    url,model=settings()
    # Explicit local profile: no price assumptions, no budget forms, not a free channel.
    if a.get("execution_profile")=="local_test_no_cost":
        need(a.get("service")==url and a.get("model")==model and
             a.get("external_upload_approved") is True,"本地任务与当前图片通道不一致")
        local_run_receipt(root,a)
        return dict(service=url,model=model,execution_profile="local_test_no_cost",
                    policy=signature(a)),None
    need(a.get("service")==url and a.get("model")==model and
         a.get("external_upload_approved") is True,
         "尚未授权本项目使用此中转地址与模型")
    name=a.get("approval_evidence")
    need(isinstance(name,str) and name.startswith("evidence/"),"审批文件须位于 evidence")
    proof=safe(root,name,file=True)
    need(proof.stat().st_size and digest_file(proof)==a.get("approval_sha256"),"外发授权凭据无效")
    need(a.get("snapshot")==current_manifest(root,p)["snapshot_id"],"图纸已改变，重新确认外发范围")
    if not any(k in a for k in ("max_paid_calls","max_paid_cost","call_cost_ceiling","currency","paid_calls_used","paid_cost_used")):
        return dict(service=url,model=model,policy=signature(a)),None
    need(a.get("currency"),"已配置费用限制但未指定币种")
    need(all(type(a.get(k,0)) is int and a.get(k,0)>=0 for k in ("paid_calls_used","max_paid_calls"))
         and a.get("paid_calls_used",0)<a.get("max_paid_calls",0),"可用调用次数不足")
    a.setdefault("paid_cost_used",0)
    a.setdefault("paid_calls_used",0)
    for k in ("paid_cost_used","max_paid_cost","call_cost_ceiling"):
        need(type(a.get(k)) in (int,float) and math.isfinite(a[k]) and a[k]>=0,"须确认真实单次费用上限、币种与总预算")
    total=Decimal(str(a["paid_cost_used"]))+Decimal(str(a["call_cost_ceiling"]))
    need(total<=Decimal(str(a["max_paid_cost"])),"调用将超出项目预算")
    return dict(service=url,model=model,currency=a["currency"],ceiling=a["call_cost_ceiling"],
                policy=signature({k:v for k,v in a.items() if k not in ("paid_calls_used","paid_cost_used")})),float(total)

def size_for(spec):
    if "pixels" in spec:
        return "%dx%d"%tuple(spec["pixels"])
    w,h=spec["ratio"]
    value=os.environ.get("CAD_IMAGE_SIZE",{(16,9):"1536x864",(2,1):"1536x768",(1,1):"1024x1024"}.get((w,h),""))
    need(re.fullmatch(r"[1-9]\d{1,4}x[1-9]\d{1,4}",value) and
         not size_issue(spec,"room",tuple(map(int,value.split("x")))),"设置与机位比例相符的 CAD_IMAGE_SIZE")
    return value

def reserve(root,ctx,view,row,prompt,bundle,previous):
    cfg,_=authorize(root,read_json(root,PROJECT))
    if view=="birdseye":
        plan=read_json(root,"references/production-plan.json")
        source=ctx["drawings"][0]
        refs=layout_brief.room_images(root,source,None,None,plan["views"][view].get("cad_page",1))
        if previous:
            refs["repair"]=previous["file"]
            if row.get("protect_file")!=previous["file"]:
                refs["original"]=row["protect_file"]
        bundle["reference_images"]=refs
    refs=bundle["reference_images"]
    plan=read_json(root,"references/production-plan.json")
    for i,file in enumerate(plan.get("style_references",[])+plan["views"][view].get("same_version_sources",[])):
        need(Path(file).suffix.lower() in (".jpg",".jpeg",".png",".pdf"),"附图请使用 PNG、JPEG 或单页 PDF")
        if file.lower().endswith(".pdf"):
            import pypdfium2
            with pypdfium2.PdfDocument(str(safe(root,file,file=True))) as doc:
                need(len(doc)==1,"同版详图须选定单页")
            file=layout_brief.room_images(root,file,None,None,1)["cad"]
        refs["support"+str(i+1)]=file
    if previous:
        primary="original" if "original" in refs else "repair"
        refs={primary:refs[primary],**refs}
        bundle["reference_images"]=refs
    order="、".join(refs)
    prompt="\n".join(line for line in prompt.splitlines() if not line.startswith("按顺序使用参考图："))
    prompt+="\n实际参考图按此顺序提交："+order
    if previous:
        prompt+="。第一张为修复底图，其他图片只作为对照。"
    for path in refs.values():
        row["inputs"][path]=digest_file(safe(root,path,file=True))
    row["relay"]=dict(config=cfg,prompt=prompt,size=size_for(row["output_format"]),view=view,
                      order=list(refs))
    return prompt

def multipart(model,prompt,size,images):
    boundary="cad"+uuid.uuid4().hex
    buf=io.BytesIO()
    def part(name,data,extra=""):
        buf.write((f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"'+extra+'\r\n\r\n').encode())
        buf.write(data)
        buf.write(b"\r\n")
    for name,text in (("model",model),("prompt",prompt),("size",size),("n","1"),("response_format","b64_json")):
        part(name,text.encode("utf-8"))
    need(images,"无参考图，禁止改用纯文本生成")
    for i,data in enumerate(images):
        with Image.open(io.BytesIO(data)) as im:
            ext={"PNG":"png","JPEG":"jpeg"}.get(im.format)
            need(ext,"参考图仅支持 PNG/JPEG")
            im.verify()
        part("image[]",data,f'; filename="ref-{i:02d}.{ext}"\r\nContent-Type: image/{ext}')
    buf.write(f"--{boundary}--\r\n".encode())
    return buf.getvalue(),"multipart/form-data; boundary="+boundary

def send(url,token,body,mime):
    u=urlsplit(url)
    conn=http.client.HTTPSConnection(u.hostname,u.port or 443,timeout=240)
    try:
        conn.request("POST",u.path+"/images/edits",body,
                     {"Authorization":"Bearer "+token,"Content-Type":mime})
        response=conn.getresponse()
        if response.status!=200:
            # Only expose bounded, identifier-like diagnostic fields, not arbitrary
            # remote text (which may echo customer material or credentials).
            detail=""
            if response.getheader("Content-Type", "").lower().startswith("application/json"):
                try:
                    err=json.loads(response.read(8192)).get("error",{})
                    if isinstance(err,dict):
                        detail=" "+" ".join(f"{k}={err[k]}" for k in ("type","code","param")
                            if re.fullmatch(r"[a-zA-Z0-9_.\[\]-]{1,64}",str(err.get(k) or "")) and str(err[k])!=token)
                except (ValueError,AttributeError):
                    pass
            raise ValueError("中转 HTTP "+str(response.status)+detail+"，未跟随重定向或自动重试")
        raw=response.read(LIMIT+1)
        need(len(raw)<=LIMIT,"回包超过上限")
        entries=json.loads(raw)["data"]
        need(len(entries)==1 and "b64_json" in entries[0],"须返回单张 b64_json，不下载第三方链接")
        data=base64.b64decode(entries[0]["b64_json"],validate=True)
        with Image.open(io.BytesIO(data)) as im:
            need(im.format=="PNG" and not getattr(im,"is_animated",False),"需返回静态 PNG")
            im.load()
        return data
    finally:
        conn.close()

def verify_receipt(root,row,request):
    receipt=row.get("relay_receipt")
    need(receipt and row.get("relay_attempt") and
         list(row["reference_images"].items())==list(request.get("actual_reference_images",{}).items()) and
         all(receipt[k]==request.get(k) for k in ("file","sha256","generation_id")) and
         receipt["reference_images"]==row["reference_images"] and
         request.get("actual_reference_images")==row["reference_images"] and
         receipt["ticket"]==row["ticket"] and receipt["prompt_sha256"]==row["prompt_sha256"],
         "中转回执与实际候选、参考图或工单不符")

def render(root,ticket):
    from production import context,production_channel,locked_bird,good
    import quality
    token=key()
    with exclusive(safe(root,"state/production.lock")):
        p=read_json(root,PROJECT)
        record=read_json(root,LEDGER)
        need(record["project_id"]==p["project_id"],"项目不符")
        rows=[(v,h[-1]) for v,h in record["rounds"].items() if h and h[-1]["ticket"]==ticket]
        need(len(rows)==1,"工单不存在")
        view,row=rows[0]
        need(row["status"]=="pending" and row["channel"]=="relay" and
             "invalidated_by" not in row and not row.get("relay_attempt"),"工单已使用、失效或未批准")
        need(row["qa_version"]==quality.VERSION,"版本改变，不能复用工单")
        cfg,total=authorize(root,p)
        ctx=context(root,view,p)
        quality.bind(root,ctx,record,"begin",{})
        need(production_channel(root,ctx)=="relay" and ctx["audit_id"]==row["audit_id"] and
             all(ctx[k]==row[k] for k in ("snapshot","approval","recognition")),"通道或源审核已变")
        if view!="birdseye":
            bird=locked_bird(root,record,ctx)
            need(row["inputs"].get(bird["file"])==bird["sha256"],"鸟瞰已变")
            for dep in ctx["ranked_views"][:ctx["ranked_views"].index(view)]:
                other=record["rounds"][dep][-1]
                good(root,other,ctx)
                if dep in ctx["linked"]:
                    need(row["reference_images"].get("linked:"+dep)==other["file"],"关联图已变")
        job=row["relay"]
        need(job["order"]==list(row["reference_images"]) and job["view"]==view,"参考图顺序或机位被更改")
        need(cfg==job["config"] and signature(job["prompt"])==row["prompt_sha256"] and
             size_for(row["output_format"])==job["size"],"配置或指令已改变")
        for path,h in row["inputs"].items():
            need(digest_file(safe(root,path,file=True))==h,"输入已改变")
        images=[]
        for path in row["reference_images"].values():
            data=safe(root,path,file=True).read_bytes()
            need(hashlib.sha256(data).hexdigest()==row["inputs"][path],"图片已改变")
            images.append(data)
        body,mime=multipart(cfg["model"],job["prompt"],job["size"],images)
        path="state/private-candidates/relay-"+ticket+".png"
        target=safe(root,path)
        target.parent.mkdir(exist_ok=True)
        need(not target.exists(),"候选已存在，禁止覆盖")
        if total is not None:  # Legacy profile only.
            p["authorization"]["paid_calls_used"]+=1
            p["authorization"]["paid_cost_used"]=total
        row["relay_attempt"]=dict(started=now(),payload_hash=hashlib.sha256(body).hexdigest())
        atomic_json(root,PROJECT,p)
        atomic_json(root,LEDGER,record)
        data=send(cfg["service"],token,body,mime)
        with target.open("xb") as stream:
            stream.write(data)
        receipt=dict(file=path,sha256=digest_file(target),ticket=ticket,generation_id="relay-"+ticket,
                     reference_images=row["reference_images"],prompt_sha256=row["prompt_sha256"])
        row["relay_receipt"]=receipt
        row["actual_reference_images"]=row["reference_images"]
        atomic_json(root,LEDGER,record)
        return dict(view=view,channel="relay",actual_inputs=row["inputs"],actual_prompt=job["prompt"],
                    actual_reference_images=row["reference_images"],next="review",
                    **{k:receipt[k] for k in ("ticket","generation_id","file","sha256")})

def probe(out):
    url,model=settings()
    images=[]
    for color in ("red","blue"):
        b=io.BytesIO()
        Image.new("RGB",(512,512),color).save(b,format="PNG")
        images.append(b.getvalue())
    need(not out.exists(),"请选用空闲文件名")
    size=size_for({"ratio":[16,9]})
    body,mime=multipart(model,"Two adjacent flat panels matching the two input colors in order, no lettering.",size,images)
    data=send(url,key(),body,mime)
    with out.open("xb") as f:
        f.write(data)
    return dict(file=str(out),transport="ok",next="请核对左红右蓝。不能据此判定建筑还原能力")

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    sub=parser.add_subparsers(dest="action",required=True)
    trial=sub.add_parser("probe")
    trial.add_argument("out",type=Path)
    trial.add_argument("--approve-one-paid-test",action="store_true",required=True)
    prod=sub.add_parser("render")
    prod.add_argument("root")
    prod.add_argument("ticket")
    args=parser.parse_args()
    try:
        result=probe(args.out) if args.action=="probe" else render(root_path(args.root),args.ticket)
        print(json.dumps(result,ensure_ascii=False))
    except Exception as exc:
        msg=str(exc) if type(exc) is ValueError else type(exc).__name__
        print(json.dumps(dict(blockers=[msg,"如已发起请求，请先查账和工单，禁止自动重试"]),ensure_ascii=False))
        sys.exit(2)
