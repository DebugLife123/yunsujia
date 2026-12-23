"""Evidence contracts, reproducible visual checklist scoring and advisory shortlist.
No claim of autonomous pixel-to-CAD recognition or customer authentication.
"""
import re
from hashlib import sha256
from fractions import Fraction
from PIL import Image
from project_tool import safe, digest_file, read_json
from recognition_guard import signature
from provider_review import HESITATION
from layout_brief import check, words, edit_box

VERSION = "1.5.13"
WEIGHTS = dict(outline=15, wall=20, room=15, aperture=15, route=15, furniture=15, detail=5)
RISK = re.compile(r"缺少|少了|多了|不对|未画|未见|疑问|不详|待定|待查|或许|大概|暂定|不确定|错画|有误|无法确认|缺失|漏画|遗漏|多画|错位|错误|错向|错墙|不符|不一致|不正确|不匹配|相反|镜像翻转|擅自|偏移|疑似|可能是|推测|猜测|待确认|待核|无法|看不清|不确定|未核|未确认|不清楚|矛盾|不明|遮挡未见|\b(?:wrong|missing|unclear|unverified|unknown|mismatch|conflict|uncertain|fail(?:ed)?|incorrect|not visible|does not match)\b", re.I)
GENERIC = {"无","是","同上","见图","一致","合格","通过","确认","已确认","ok","pass","yes","true","n/a","none","tbd","unknown","待定","不详","待补"}

# Uncertain text can be recorded on a hold, never as an accepted structural fact.
DOUBT = re.compile(r"推断|推定|推想|臆测|估计|假定|假设|暂按|先按经验|按惯例|依经验|通常为|按常规|默认认定|看起来像|应该有|似为|像是|未能核实|尚待|待复核|未证实|无法辨认|未标清|有待|尚未核对|未经核实|可能|\b(?:assum(?:ed|e|ption)|guess(?:ed)?|likely|presumed|inferred|tentative|uncertain)\b",re.I)
CONFLICT = re.compile(r"穿墙|穿模|凭空|应遮挡却|本应.+(?:却|实际)|多出|错放|漏掉|反了|左右颠倒|左右反置|与.+相悖|偏差待修|实际偏差|不通过|需(?:要)?返修|需要修正|未达标|偏离图纸|相互冲突|明显冲突|违背|仍有偏差|观察与.+冲突")

def fact(text, key):
    value = words(text, key)
    check(value.casefold() not in GENERIC and not RISK.search(value) and not HESITATION.search(value) and not DOUBT.search(value) and not CONFLICT.search(value), "证据不足或与通过矛盾，须先核实 "+key)
    return value

def compare_claim(value, observed, key):
    """Only compare unambiguous statements in the same coordinate system."""
    for prefix in ("图纸","图面","画面","镜头","屏幕","CAD"):
        for options in ("左右","上下"):
            pattern=prefix+r"(?:的)?(["+options+"])"
            a,b=(set(re.findall(pattern,t,re.I)) for t in (value,observed))
            check(not (len(a)==len(b)==1 and a!=b),"观察方位与放行结论矛盾 "+key)
    for unit in ("把椅子","把餐椅","张床","个台盆","个马桶","扇窗","扇门","个座位","根柱"):
        def counts(t):
            t=t.translate(str.maketrans("零一二两三四五六七八九","01223456789"))
            return set(re.findall(r"(?<![.十0-9])([0-9]+)\s*"+unit,t))
        a,b=counts(value),counts(observed)
        check(not (len(a)==len(b)==1 and a!=b),"观察数量与放行结论矛盾 "+key)
    for pattern in (r"墙段[ =]*(W[0-9A-Za-z_-]+)",r"门扇(关闭|开启)",r"玻璃(固定|可开启)"):
        a,b=(set(re.findall(pattern,t)) for t in (value,observed))
        check(not (len(a)==len(b)==1 and a!=b),"所属墙或开闭状态与观察矛盾 "+key)


def room_anchors(master,subset,house,spec,view,inventory):
    """Each room has its own CAD facts. Bird and room reuse the exact same registry."""
    objects={o["id"]:o for o in inventory}
    for rid,room in house["rooms"].items():
        anchors=room.get("anchors")
        roles={"enclosure","furnishing"}
        label=rid+" "+room["use"]
        if re.search(r"卫生间|主卫|次卫|客卫|公卫|套卫|洗手间|洗浴|卫浴|厕所|淋浴间|盥洗|浴室|bath(room)?|toilet|washroom|restroom|powder room|\bwc\b",label,re.I):
            roles.update(("access","basin","toilet","shower","partition","window"))
        if re.search(r"厨房|中厨|西厨|厨区|kitchen",label,re.I):
            roles.update(("access","hob","sink","worktop","seats","window"))
        check(isinstance(anchors,dict) and roles<=anchors.keys(),
              rid+" 未逐项核实建筑结构与家具设备 "+str(sorted(roles-set(anchors if isinstance(anchors,dict) else {}))))
        seen=set()
        for name,a in anchors.items():
            words(name,"房间约束编号")
            key="anchor:"+rid+":"+name
            check(key not in master and isinstance(a,dict),"重复或无效的房间约束 "+key)
            where=fact(a.get("location"),key+" 原图位置")
            expected=fact(a.get("expected"),key+" 事实")
            check(expected not in seen,"不同构件不能共用笼统结论 "+key)
            seen.add(expected)
            check(a.get("status") in ("drawing_clear","customer_confirmed"),"资料未核实禁止生图 "+key)
            wall=a.get("wall_id")
            placement=a.get("placement")
            check(not (placement and wall),"位置证据须唯一 "+key)
            if name in ("access","window"):
                kinds=("window",) if name=="window" else ("door","opening","stair_access")
                ids={i for i,o in objects.items() if o["kind"] in kinds and rid in house["members"].get(i,[])}
                oid=a.get("element")
                if placement=="absent":
                    check(not ids and not oid,"房间开口清单与不存在的结论相冲突 "+key)
                else:
                    check(oid in ids,"未绑定本房间真实的开口编号 "+key)
                    check(wall==objects[oid].get("wall_id"),"开口所属墙与原图不符 "+key)
            if name in ("basin","toilet","shower","hob","sink","worktop","seats","partition","window","access","furnishing") and not wall:
                check(placement in ("absent","freestanding","floor","divider","open_boundary","group"),
                      "请核实所属墙或真实布置 "+key)
                check(placement!="group" or name=="furnishing","设备须逐个定位 "+key)
                if placement=="absent":
                    check(re.search(r"无|没有|不设|未设|不存在|不配|不含|\b(no|absent|without)\b",expected,re.I),
                          "不存在的结论须有明确的原图或客户依据 "+key)
            if wall is not None:
                check(objects.get(wall,{}).get("kind")=="wall" and rid in house["members"].get(wall,[]),
                      "墙段不属于本房间 "+key)
                check(re.search("墙段"+re.escape(wall)+r"(?![0-9A-Za-z_-])",expected),"请在期望事实中标出所属墙段编号 "+key)
            entry=dict(location=where,expected=expected,authority=a["status"],
                       group="furniture" if name in ("furnishing","basin","toilet","shower","hob","sink","worktop","seats") else
                       "aperture" if name in ("window","access") else "wall")
            if wall or placement:
                entry["binding"]="wall:"+wall if wall else placement
            master[key]=entry
            if view=="birdseye" or rid in spec.get("layout_rooms",[]):
                subset[key]=entry


def template(ctx):
    return dict(snapshot=ctx["snapshot"], recognition=ctx["recognition"], reviewer="",
        items={k:dict(expected_hash=signature(v), status="", source="", location="", value="", reverse="", **({"route":[]} if k in ctx["routes"] else {}))
               for k,v in ctx["master"].items()},
        census={k:[] for k in ctx["census"]}, unresolved=[])

def audit(root, ctx, record):
    check(isinstance(record,dict), "先完成全屋资料审核 audit")
    fields=template(ctx)
    check(all(record.get(k)==fields[k] for k in ("snapshot","recognition")), "资料已变，请重新核对原图")
    words(record.get("reviewer"),"识图复核人")
    check(record.get("unresolved")==[], "集中确认未解决疑点后再审核")
    census=record.get("census")
    check(isinstance(census,dict) and census.keys()==ctx["census"].keys(), "按原图重新清点全屋构件")
    for kind, ids in ctx["census"].items():
        check(isinstance(census[kind],list) and sorted(census[kind])==ids,"反向清点与清单不同 "+kind)
    items=record.get("items")
    check(isinstance(items,dict) and items.keys()==fields["items"].keys(),"逐项核实结构、动线和家具，禁止漏项")
    pending=[]
    for k,item in items.items():
        check(item.get("expected_hash")==fields["items"][k]["expected_hash"],"清单已变 "+k)
        if item.get("status") not in ("drawing_clear","customer_confirmed"):
            pending.append(k)
            continue
        path=item.get("source")
        if item["status"]=="drawing_clear":
            check(path in ctx["drawings"],"必须引用本版原图或同版详图 "+k)
        else:
            check(path in ctx["confirmations"].get(item.get("issue_id"),[]) and path.startswith("evidence/"),"须引用已登记客户答复 "+k)
            check(digest_file(safe(root,path,file=True))==item.get("sha256"),"客户答复已变 "+k)
        for field in ("location","value","reverse"):
            fact(item.get(field),k+" "+field)
        if k.startswith("anchor:"):
            entry=ctx["master"][k]
            check(item["status"]==entry["authority"] and item["value"].strip()==entry["expected"],
                  "审核值或依据与原图房间清单冲突 "+k)
            compare_claim(item["value"],item["reverse"],k)
            check(not re.search(r"未注明|未提供|未标注|未表达|看不出|尚不|依据不足|暂缺|未核对",item["value"]),
                  "留白不等于不存在，请查证 "+k)
        if k in ctx.get("routes",{}):
            check(item.get("route")==ctx["routes"][k],"请沿原图重新逐段核实通行路径 "+k)
        check(item["value"].strip()!=item["reverse"].strip(),"请反向核对原图，勿复制结论 "+k)
    check(not pending,"集中澄清未确定项 "+"、".join(sorted(pending)))
    for field in ("location","value","reverse"):
        check(len({i[field].strip() for i in items.values()})>1,"禁止用同一条笼统依据签认全屋 "+field)
    return signature(record)

def score(ctx, results, source, aggregate, changes=None):
    groups={k:[] for k in WEIGHTS}
    veto=[]
    anchors={k:[] for k in WEIGHTS}
    for k,item in results.items():
        group=ctx["groups"][k]
        (anchors if k.startswith("anchor:") else groups)[group].append(item["result"])
        if group!="detail" and item["result"]!="pass":
            veto.append(k)
    for key,item in source.items():
        groups["aperture" if key.startswith("door-display:") else "detail"].append(item["result"])
        if item["result"]!="pass":
            veto.append("source:"+key)
    relations={k:[] for k in WEIGHTS}
    for key,r in ctx.get("frame",{}).get("rules",{}).items():
        group=ctx["groups"][r["ref"]]
        relations[group].append((changes or {}).get("spatial:"+key,{}).get("result","pass"))
    for key,val in aggregate.items():
        if val!="pass":
            veto.append("review:"+key)
    # Extra visibility checks cannot dilute a failure in the underlying inventory.
    active={k:(groups[k],relations[k],anchors[k]) for k in WEIGHTS if groups[k] or relations[k] or anchors[k]}
    ratios={k:min(Fraction(v.count("pass"),len(v)) for v in pair if v) for k,pair in active.items()}
    pct=100*sum(WEIGHTS[k]*ratios[k] for k in active)/sum(WEIGHTS[k] for k in active)
    return dict(score=int(100*pct)/100,threshold_met=pct>=95,veto=sorted(veto),
        groups={k:dict(passed=g.count("pass"),total=len(g),weight=WEIGHTS[k],
                       relation_passed=r.count("pass"),relation_total=len(r),
                       anchor_passed=a.count("pass"),anchor_total=len(a),rate=float(ratios[k])) for k,(g,r,a) in active.items()})


def validate_observations(ctx, request, results, source, changes=None):
    for k,item in results.items():
        if item["result"]=="pass":
            fact(item["observed"],k)
            edit_box(item)
            if k in ctx["routes"]:
                check(item.get("route")==ctx["routes"][k],"候选通行路径与原图不符 "+k)
            check(fact(item.get("value"),k)==ctx["values"][k],"实测值与已确认依据不同 "+k)
            binding=ctx["master"][k].get("binding")
            if binding:
                check(item.get("binding")==binding,"实际所属墙或设备位置与原图不符 "+k)
            compare_claim(item["value"],item["observed"],k)
            check(item["observed"].strip()!=item["value"].strip(),"请另写候选图实际所见 "+k)
    seen=[v["observed"].strip() for v in results.values() if v["result"]=="pass"]
    check(len(seen)==len(set(seen)),"各项观察须具体，不能重复套用")
    for k,item in source.items():
        if item["result"]=="pass":
            fact(item["observed"],k)
            compare_claim(ctx["source_checks"][k],item["observed"],k)
            check(item["observed"].strip()!=ctx["source_checks"][k].strip(),"不能照抄检查要求 "+k)
            edit_box(item)
    for k in ("local","scene","related"):
        detail=request.get("review_details",{}).get(k,{})
        if request[k]=="pass" and detail:
            fact(detail.get("observed"),k)
    if not changes and all(i["result"]=="pass" for i in [*results.values(),*source.values()]) and all(request[k]=="pass" for k in ("local","scene","related")):
        fact(request["notes"],"复检备注")

def pixels(path):
    with Image.open(path) as image:
        return signature([image.size,sha256(image.convert("RGBA").tobytes()).hexdigest()])

def image_rounds(root,rows):
    def empty(r):
        return (r.get('channel')=='relay' and r.get('status')=='reconciled'
                and r.get('reconciliation',{}).get('outcome')=='quarantined'
                and r.get('relay_attempt') and not r.get('relay_receipt') and not r.get('file')
                and not (root/'state/private-candidates'/('relay-'+r['ticket']+'.png')).exists())
    return [r for r in rows if not empty(r)]

def shortlist(root,ctx,rows):
    rows=image_rounds(root,rows)
    check(rows and rows[-1]["status"]=="QA_REVIEW_REQUIRED" and rows[-1].get("qa_version")==VERSION,
          "QA_REVIEW_REQUIRED: 尚未完成初图及三次自动局修")
    check(all(r.get("status") in ("failed","QA_REVIEW_REQUIRED") for r in rows[:4]) and len(rows)>=4,
          "需先核实四轮真实复检记录")
    ranked=[]
    for r in rows:
        if (r.get("qa_version")!=VERSION or r.get("audit_id")!=ctx["audit_id"] or
            r.get("recognition")!=ctx["recognition"] or r.get("snapshot")!=ctx["snapshot"] or
            r.get("status") not in ("failed","QA_REVIEW_REQUIRED") or r.get("pixel_issue") or
            r.get("protection_issue") or r.get("baseline_conflict") or not r.get("differences") or
            any(d.get("result")!="fail" or "box" not in d for d in r["differences"].values())):
            continue
        try:
            path=safe(root,r["file"],file=True)
            if digest_file(path)!=r["sha256"] or digest_file(safe(root,r["proof"],file=True))!=r["proof_hash"]:
                continue
            if r.get("style_proof") and digest_file(safe(root,r["style_proof"],file=True))!=r["style_hash"]:
                continue
            pixel_hash=pixels(path)
        except (ValueError,OSError):
            continue
        q=r["quality"]
        ranked.append(((len(q["veto"]),-q["score"],len(r["differences"]),-r["round"]),pixel_hash,r))
    chosen=[]
    seen=set()
    for _,h,r in sorted(ranked,key=lambda x:x[0]):
        if h in seen:
            continue
        seen.add(h)
        chosen.append({k:r[k] for k in ("file","sha256","round","quality","differences")})
        if len(chosen)==2:
            break
    check(len(chosen)==2, "不足两张不同且可核验的候选，暂停并说明原因，不得凑数")
    return dict(status="CHOICE_ONLY",label="待纠偏候选，未通过验收，不得用于分房或交付",
                snapshot=ctx["snapshot"],options=chosen,
                offer=signature([ctx["audit_id"],rows[-1]["ticket"],chosen]))

def select(root,ctx,rows,request):
    offer=shortlist(root,ctx,rows)
    path=request["choice_evidence"]
    check(path.startswith("evidence/"),"请保留客户选择原件")
    response=read_json(root,path)
    check(response.get("offer")==offer["offer"] and response.get("confirmed") is True,"请选择当前两张候选之一")
    words(response.get("provider"),"客户确认来源")
    check(not HESITATION.search(str(response.get("feedback",""))),"客户意见不明确")
    words(response.get("feedback"),"客户局部修改意见")
    check(response.get("sha256") in [v["sha256"] for v in offer["options"]],"选择与本次候选不一致")
    row=next(r for r in rows if r.get("sha256")==response["sha256"])
    keys=response.get("fix_keys")
    check(isinstance(keys,list) and keys and all(k in row["differences"] for k in keys),"客户修改范围须对应已定位偏差")
    return row,dict(response,path=path,hash=digest_file(safe(root,path,file=True)))

def enrich(ctx, prediction, answers, confirmation, plan, view):
    objects={o["id"]:o for o in prediction["objects"]}
    ctx["drawings"]=[prediction["source_path"],*plan["views"]["birdseye"].get("same_version_sources",[])]
    ctx["confirmations"]={i["id"]:i.get("evidence",[]) for i in confirmation["issues"]
                          if i["status"]=="resolved" and i.get("resolution")!="drawing_clear"}
    ctx["census"]={kind:sorted(k for k,o in objects.items() if o["kind"]==kind)
                   for kind in {"room","wall","opening","door","window","furniture",*(o["kind"] for o in objects.values())}}
    ctx["groups"]={}
    ctx["routes"]={"area:"+room:area["route"] for room,area in answers["whole_house"]["rooms"].items()}
    for room,area in answers["whole_house"]["rooms"].items():
        key="furniture:"+room
        moveable=fact(area.get("furniture"),room+" 家具数量、位置和朝向或原图未标依据")
        ctx["master"][key]=dict(location=ctx["master"]["object:"+room]["location"],
                                 expected="固定："+area["fixed"]+"；活动："+moveable)
        if "area:"+room in ctx["checklist"]:
            ctx["checklist"][key]=ctx["master"][key]
    room_anchors(ctx["master"],ctx["checklist"],answers["whole_house"],plan["views"][view],view,prediction["objects"])
    for k,v in ctx["master"].items():
        if k.startswith("anchor:"):
            ctx["groups"][k]=v["group"]
            continue
        # Check unresolved markers without treating historical explanatory notes as verdicts.
        fact(v["expected"],k+" 清单原文")
        prefix,_,name=k.partition(":")
        kind=objects[name]["kind"] if prefix=="object" else prefix
        ctx["groups"][k]=dict(door="aperture",window="aperture",opening="aperture",area="route",
                               stair_access="route").get(kind,kind if kind in WEIGHTS else "detail")

def bind(root,ctx,ledger,action,request):
    key=signature([ctx["snapshot"],ctx["recognition"]])
    records=ledger.setdefault("source_audits",{})
    if action=="audit":
        record=request["audit"]
        identity=audit(root,ctx,record)
        check(key not in records or records[key]==record,"已锁定，修改事实须更新原签认和版本")
        records[key]=record
        return dict(status="source_checked",audit_id=identity,dispatch=False)
    record=records.get(key)
    ctx["audit_id"]=audit(root,ctx,record)
    ctx["values"]={k:v["value"].strip() for k,v in record["items"].items()}
    for k,item in ctx["master"].items():
        item["verified_value"]=ctx["values"][k]
    return None
