"""Enforce camera-specific plan facts before styling. No geometry inferred from pixels."""
from layout_brief import check, words, edit_box
from quality import fact, room_anchors, compare_claim
from structure_review import point
from recognition_guard import signature

VIS={"visible":"应见","partial":"部分可见","blocked":"应被遮住","outside":"画外"}
STYLE=("material","color","light","details")
ORDER="已确认 CAD 和有效更正决定结构 > 审定鸟瞰只补充无冲突的布置与材质 > 风格只控制表面、色温与灯光。"
CATEGORIES={"visibility","host_wall","count","order","level","axis","leaf","exclude","side","continuity","opening","relation"}

def cross(a,b,c):
    return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])

def cuts(a,b,c,d):
    # Only strict crossings of documented, opaque, uninterrupted spans.
    return cross(a,b,c)*cross(a,b,d)<-1e-12 and cross(c,d,a)*cross(c,d,b)<-1e-12

def projected_side(eye,aim,a,b):
    """For two points in the front half plane, cross(B-eye,A-eye) orders their rays.
    Scaling x/y by the scan aspect ratio cannot reverse the sign.
    """
    for pt in (a,b):
        check(point(pt) and sum((aim[i]-eye[i])*(pt[i]-eye[i]) for i in (0,1))>0,
              "比较锚点不在正面可见半区，先复核视线")
    sign=cross(eye,b,a)
    check(abs(sign)>1e-8,"两个锚点在同一视线上，先检查前后遮挡")
    return "right" if sign>0 else "left"


def check_ray(frame,objects,rule,view):
    key=rule["ref"]
    if not key.startswith("object:") or view=="birdseye":
        return
    obj=objects[key[7:]]
    pos=frame["eye"]
    aim=frame["aim"]
    target=obj["xy"]
    state=rule["expect"]
    if state not in ("visible","blocked"):
        return
    if obj["kind"] in ("wall","room"):
        return
    if view.startswith("room:") and state=="visible":
        dot=sum((aim[i]-pos[i])*(target[i]-pos[i]) for i in (0,1))
        check(dot>0,"可见锚点在镜头背后，请复核机位 "+key)
    crossed=set()
    for wall in objects.values():
        if wall["kind"]!="wall" or wall["page"]!=obj["page"]:
            continue
        # No guess about wall height, glazing, gaps, door swing or cut height.
        for i in wall.get("opaque_segments",[]):
            line=wall["path"]
            check(type(i) is int and 0<=i<len(line)-1,"实墙段索引错误")
            if cuts(pos,target,line[i],line[i+1]):
                crossed.add("object:"+wall["id"])
    if crossed:
        check(state=="blocked","视线穿过已核实的连续实墙段 "+key+" "+str(sorted(crossed)))
        if rule.get("by","").startswith("object:") and objects.get(rule["by"][7:],{}).get("kind")=="wall":
            check(rule["by"] in crossed or not objects[rule["by"][7:]].get("opaque_segments"),
                  "指定遮挡墙与实墙交叉核验不符 "+key)

def prepare(ctx,plan,view,objects):
    spec=plan["views"][view]
    frame=spec.get("frame")
    check(isinstance(frame,dict),"缺少机位结构卡 frame，先核 CAD、视线及遮挡")
    refs=ctx["master"]
    bird=view=="birdseye"
    check(type(frame.get("cross_space",False)) is bool,"跨空间标记无效")
    if not bird:
        check(point(frame.get("eye")) and point(frame.get("aim")) and frame["eye"]!=frame["aim"],"锁定平面机位及不同的目标点")
        check(frame.get("room") in spec["layout_rooms"],"机位所在空间缺失")
        for k in ("foreground","middle","background"):
            fact(frame.get(k),k+" 场景层次")
    rules=frame.get("rules")
    check(isinstance(rules,dict) and rules,"缺少与原图绑定的空间检查项")
    objects={o["id"]:o for o in objects}
    ctx["door_states"]={k:("leafless" if not o["has_leaf"] else "open" if k in spec.get("open_doors",{}) else "closed")
                        for k,o in objects.items() if o["kind"]=="door" and bird}
    seen={}
    kinds=set()
    for k,r in rules.items():
        words(k,"检查编号")
        check(isinstance(r,dict) and r.get("ref") in refs,"空间关系引用不存在 "+k)
        ref=r["ref"]
        field=r.get("field")
        check(field in CATEGORIES,"空间关系类型不明 "+k)
        kinds.add(field)
        fact(r.get("basis"),k+" 原页依据")
        value=r.get("expect")
        if field=="count":
            check(type(value) is int and value>=0,"数量须为非负整数")
        else:
            fact(value,k+" 预期")
        if field=="exclude":
            check(value=="absent","禁止增设的物件必须标为 absent")
        if field=="visibility":
            check(value in VIS and ref not in seen,"对象可见性重复或不明确 "+ref)
            seen[ref]=value
            if value in ("blocked","partial"):
                check(r.get("by") in refs and r["by"]!=ref,"需指明真实遮挡物 "+k)
            else:
                check(not r.get("by"),"无遮挡项不能填写遮挡物")
            check_ray(frame,objects,r,view)
        if field=="host_wall":
            check(value.startswith("object:") and ctx["groups"].get(value)=="wall","须绑定原图墙段 "+k)
            obj=objects.get(ref.removeprefix("object:"),{})
            if obj.get("wall_id"):
                check(value=="object:"+obj["wall_id"],"与 CAD 所属墙段冲突 "+k)
        if field=="side":
            check(value in ("left","right") and r.get("relative_to") in refs and r["relative_to"]!=ref,
                  "必须指定另一可见锚点及镜头左右")
        if field=="side" and view.startswith("room:"):
            a,b=(objects.get(key[7:]) if key.startswith("object:") else None for key in (ref,r["relative_to"]))
            if a and b:
                check(a["page"]==b["page"]==objects[frame["room"]]["page"],"机位与锚点必须是同页平面")
                side=projected_side(frame["eye"],frame["aim"],a["xy"],b["xy"])
                check(side==value,"镜头左右与原图投影冲突 "+k+" 应为 "+side)
    check("exclude" in kinds and kinds-{"visibility","exclude"},"须核准空间关系及禁止增设项")
    if not bird:
        check(seen and any(v in ("visible","partial") for v in seen.values()),"须明确机位应见主体")
        target=spec.get("target_room",spec["layout_rooms"][0])
        check(target in spec["layout_rooms"],"机位目标房间须关联原图空间")
        check(any(key.startswith("anchor:"+target+":") and val=="visible" for key,val in seen.items()),
              "目标房间须有可完整查验的结构或家具依据，不能全部标为遮挡、画外")
        ctx["target_room"]=target
        missing=set(ctx["checklist"])-seen.keys()
        check(not missing,"应逐一标注机位可见性 "+str(sorted(missing)))
        for key,r in rules.items():
            if r["field"]=="visibility" and r.get("by"):
                check(seen.get(r["by"]) in ("visible","partial"),"遮挡物须可见 "+key)
            if r["field"]=="side":
                check(all(seen.get(v)=="visible" for v in (r["ref"],r["relative_to"])),"左右关系须有两个可见对象")
        # Offscreen/occluded objects must be checked for absence, not certified as visible.
        for ref,val in seen.items():
            if val in ("blocked","outside"):
                ctx["checklist"].pop(ref,None)
            elif val=="partial":
                # Only assess the exposed part, never assert unseen features.
                r=next(x for x in rules.values() if x["field"]=="visibility" and x["ref"]==ref)
                fact(r.get("exposed"),ref+" 可见部分")
                ctx["checklist"].pop(ref,None)
            elif ref not in ctx["checklist"]:
                ctx["checklist"][ref]=refs[ref]
    ctx.update(frame=frame,view=view,ranked_views=sequence(ctx,plan))

def priority(spec):
    frame=spec.get("frame",{})
    return 0 if (len(spec.get("layout_rooms",[]))>1 or frame.get("cross_space") is True or
                 any(r.get("field")=="visibility" and r.get("expect") in ("blocked","partial")
                     for r in frame.get("rules",{}).values())) else 1

def prompt(ctx):
    f=ctx["frame"]
    lines=[ORDER,"先还原实墙转折、门洞、开闭、通路、同层关系和家具占位，再处理表面。禁止为展示邻室拆墙、扩口、移柱、镜像或改变门扇，不得强行把所有物体挤进镜头。"]
    if ctx["view"]=="birdseye":
        lines.append("沿原图外轮廓、内墙和洞口逐段对位。不要改动凹凸、柜体边界、庭院玻璃分扇或台面连续性。")
    else:
        lines.append(f"机位 {f['room']}，原图左上为原点、右下为(1,1)，从 {f['eye']} 朝 {f['aim']}。前景 {f['foreground']}，中景 {f['middle']}，背景 {f['background']}。")
        lines.append("只绘制该视角实际可见部分。正对平面向下观察时图纸右侧在镜头左侧。不得穿墙取景，不添加图外房间、独立柱或假开口。")
    for k,r in f["rules"].items():
        x=r["expect"]
        desc=VIS[x] if r["field"]=="visibility" else ("严禁增设" if r["field"]=="exclude" else str(x))
        if r["field"]=="side":
            desc="相对 "+r["relative_to"]+(" 在镜头左侧" if x=="left" else " 在镜头右侧")
        lines.append(f"{k} {r['ref']} / {r['basis']} → {desc}"+
                     ("，由 "+r["by"]+" 遮挡" if r.get("by") else "")+
                     ("，仅露出 "+r["exposed"] if r.get("exposed") else ""))
    return lines

def inspect(ctx,request,row):
    rules=ctx["frame"]["rules"]
    results=request.get("spatial_results")
    check(isinstance(results,dict) and rules.keys()==results.keys(),"必须逐项核对本机位的空间、遮挡及禁见清单")
    changes={}
    seen=set()
    for k,r in rules.items():
        item=results[k]
        text=words(item.get("observed"),k+" 所见")
        check(text not in seen,"空间观察不得批量复制")
        seen.add(text)
        actual=item.get("actual")
        target=r["expect"]
        check(actual is not None and actual!="","缺少实测关系 "+k)
        state="unknown" if actual=="unknown" else ("pass" if type(actual)==type(target) and actual==target else "fail")
        if r["field"]=="side" and actual!="unknown":
            def center(ref):
                entry=request["layout_results"][ref]
                x0,_,x1,_=edit_box(entry)
                return (x0+x1)/2
            dx=center(r["ref"])-center(r["relative_to"])
            check(dx!=0 and actual==("left" if dx<0 else "right"),"观察框与左右结论不符，请重新定位 "+k)
        if state=="pass" and r.get("by")!=item.get("by"):
            state="fail"
        if state=="pass" and r.get("exposed") and item.get("exposed")!=r["exposed"]:
            state="fail"
        check("result" not in item or item["result"]==state,"所填结论与实际关系矛盾 "+k)
        if state=="pass":
            fact(text,k)
            if r["field"]=="visibility":
                contradictory=dict(blocked=("完全可见","完整露出","清晰可见","全部露出","完整可见"),
                    outside=("画面内可见","完整露出","清晰可见","位于画面中","完整可见"),
                    visible=("被完全遮挡","完全被遮挡","全部被遮住","位于画外","仅露出","部分可见"),
                    partial=("完全可见","完整露出","完全被遮挡","位于画外","全部露出"))
                check(not any(x in text for x in contradictory[target]),"遮挡结论与观察矛盾 "+k)
            if r["field"]=="side":
                compare_claim("镜头"+("左" if target=="left" else "右"),text.replace("画面","镜头"),k)
            if r["field"]=="host_wall":
                compare_claim("墙段"+target[7:],text,k)
            if r["field"]=="exclude":
                check(not any(x in text for x in ("凭空出现","额外出现","多了一","另设一","新增了","仍然出现")),"禁见项与观察矛盾 "+k)
            check(text!=r["basis"],"禁止照抄图纸作为观察 "+k)
        else:
            d=dict(location=r["ref"]+" "+r["basis"],expected=str(target)+(" / 遮挡物 "+r["by"] if r.get("by") else ""),
                   observed=text,result=state,actual=actual)
            changes["spatial:"+k]=d
        if state!="unknown":
            box=edit_box(item)
            if state=="fail":
                d["box"]=box
    if ctx["view"]=="birdseye":
        for key,item in request.get("source_results",{}).items():
            if not key.startswith("door-display:"):
                continue
            obj=key.split(":",1)[1]
            target=ctx["door_states"][obj]
            if item["result"]=="pass":
                check(item.get("leaf_state")==target,"门扇画法与已核实状态不符 "+key)
    if ctx.get("target_room"):
        check(request.get("observed_room")==ctx["target_room"],"请从本图门窗与固定设备复核目标房间，防止套错同类房间")
    row["spatial_results"]=results
    if row.get("protect_file") or row.get("regenerated_from"):
        follow=request.get("repair_review",{})
        check(set(follow)=={"modified","boundary","whole","related"},"局修必须复查修改区、边界、整图、关联机位")
        for k,item in follow.items():
            status=item.get("result")
            check(status in ("pass","fail","unknown"),"修后复检状态无效")
            text=words(item.get("observed"),k)
            if status=="pass":
                fact(text,k)
            else:
                d=dict(location=k,expected="按 CAD 保持修改区、边界及关联视角一致",observed=text,result=status)
                if status=="fail":
                    d["box"]=edit_box(item)
                changes["repair:"+k]=d
        check(len({i["observed"].strip() for i in follow.values()})==4,"修后各区域须独立检查")
        row["repair_review"]=follow
    if ctx["view"]=="birdseye" and changes and all(d["result"]=="fail" for d in changes.values()):
        local_only([d["box"] for d in changes.values()])
    return changes

def style(row,request,view,image_round=None):
    check(row["status"] in ("structure_passed","style_unknown"),"结构未通过，不能验收风格")
    check(request["ticket"]==row["ticket"] and request["sha256"]==row["sha256"],"风格复检候选不一致")
    check(request.get("structure_receipt")==row["receipt"],"须先核对当前结构复检回执")
    checks=request.get("style_results")
    check(isinstance(checks,dict) and checks.keys()==set(STYLE),"逐项复核材质、色调、灯光和细部")
    changes={}
    for k,item in checks.items():
        text=words(item.get("observed"),k)
        status=item.get("result")
        check(status in ("pass","fail","unknown"),"风格结论无效")
        if status=="pass":
            fact(text,k)
        else:
            d=dict(location=k,expected="与审定材质表、鸟瞰及风格约定一致",observed=text,result=status)
            if status=="fail":
                d["box"]=edit_box(item)
            changes["style:"+k]=d
    check(len({item["observed"].strip() for item in checks.values()})==4,"风格各项须独立核对")
    if changes and all(d["result"]=="fail" for d in changes.values()):
        local_only([d["box"] for d in changes.values()])
    if row["status"]=="style_unknown":
        check(row["style_proof"]!=request["proof"],"待核实风格须补交新凭据")
        row.setdefault("style_history",[]).append([row["style_results"],row["style_proof"],row["style_hash"]])
    row.update(style_results=checks,differences=changes,style_proof=request["proof"],style_reviewer=words(request.get("reviewer"),"风格审核人"))
    if any(d["result"]=="unknown" for d in changes.values()):
        status="style_unknown"
    elif changes:
        status="QA_REVIEW_REQUIRED" if (image_round or row["round"])>=(4 if view=="birdseye" else 3) else "failed"
    else:
        status="passed"
    row.update(status=status,style_receipt=signature(request))
    return dict(status=status,round=row["round"],quality=row["quality"],differences=changes)

def sequence(ctx,plan):
    remaining=sorted((v for v in ctx["views"] if v!="birdseye"),
                     key=lambda v:priority(plan["views"][v]))
    order=[]
    while remaining:
        ready=next((v for v in remaining if set(plan["views"][v].get("depends_on",[]))<=set(order)|{"birdseye"}),None)
        check(ready,"机位依赖有环或引用不存在，请修正计划")
        remaining.remove(ready)
        order.append(ready)
    return order

def local_only(boxes):
    """Reject a full-frame change, even when split into multiple rectangles."""
    if not boxes:
        raise ValueError("缺少明确的局修区域")
    cuts=sorted({0,1,*[x for x0,y0,x1,y1 in boxes for x in (x0,x1)]})
    for left,right in zip(cuts,cuts[1:]):
        top=0
        for a,b in sorted((y0,y1) for x0,y0,x1,y1 in boxes if x0<=left and x1>=right):
            if a>top:
                return
            top=max(top,b)
        if top<1:
            return
    raise ValueError("局修范围覆盖整图，退回重新标注真实偏差，不能用整幅重画代替局修")

def draft(root,view):
    """Create empty entries before scope approval, without suggesting any spatial facts."""
    import json
    from project_tool import read_json, safe
    from layout_brief import compile_inventory
    plan=read_json(root,"references/production-plan.json")
    spec=plan["views"][view]
    basis=read_json(root,"state/recognition-confirmation.json")["basis"]
    def load(k):
        path=basis[k]["path"]
        check(path.startswith("references/recognition/"),"无效识图路径")
        return json.loads(safe(root,path,file=True).read_text(encoding="utf-8"))
    inventory=load("prediction")["objects"]
    house=load("answers")["whole_house"]
    master,subset=compile_inventory(inventory,house,spec,view)
    for rid in house["rooms"]:
        key="furniture:"+rid
        master[key]=dict(location=rid,expected=house["rooms"][rid].get("furniture"))
        if "area:"+rid in subset:
            subset[key]=master[key]
    room_anchors(master,subset,house,spec,view,inventory)
    rules={}
    f={"rules":rules}
    if view!="birdseye":
        f.update(eye=[],aim=[],room="",foreground="",middle="",background="")
        for ref in subset:
            rules["vis-"+ref]=dict(ref=ref,field="visibility",expect="",basis="")
    rules["ban"]=dict(ref="",field="exclude",expect="absent",basis="")
    rules["link"]=dict(ref="",field="relation",expect="",basis="")
    return dict(dispatch=False,view=view,frame=f,available_refs=sorted(master),status="DRAFT_ONLY")


def room_template(ctx):
    refs={r["ref"] for r in ctx["frame"]["rules"].values() if r["field"]=="visibility"}
    return dict(cad_box=[],bird_box=[],scale="",boundary="",items={
        ref:[dict(name="",count=None,position="",facing="",appearance="",visibility="",by="",
                  pose={k:"" for k in sorted(POSE_FIELDS)})]
        for ref in sorted(refs) if ref.startswith("furniture:")})


def room_checks(ctx,card):
    """Bind each furniture group to a room and to the confirmed visibility list."""
    template=room_template(ctx)
    check(isinstance(card,dict) and card.keys()==template.keys(),"按 brief 的 room_template 补齐逐房记录")
    check(isinstance(card["items"],dict) and card["items"].keys()==template["items"].keys()
          and card["items"],"逐房家具清单与机位不符")
    checks={key:fact(card.get(key),key) for key in ("scale","boundary")}
    vis={r["ref"]:r["expect"] for r in ctx["frame"]["rules"].values() if r["field"]=="visibility"}
    for ref,items in card["items"].items():
        check(isinstance(items,list) and items,"逐件列明家具，无家具须给依据 "+ref)
        for item in items:
            name=fact(item.get("name"),ref)
            key=ref+"/"+name
            n=item.get("count")
            check(key not in checks and type(n) is int and n>=0,"家具重复或数量未核实 "+key)
            state=item.get("visibility")
            check(state in VIS,"逐件核对可见范围 "+key)
            if vis[ref] in ("blocked","outside"):
                check(state==vis[ref],"家具与整组遮挡矛盾 "+key)
            where=fact(item.get("position"),key)
            by=item.get("by")
            if state in ("blocked","partial"):
                check(by!=ref and vis.get(by) in ("visible","partial"),"须绑定可见遮挡物 "+key)
            else:
                check(not by,"无遮挡项不能填遮挡者 "+key)
            if n==0:
                check(len(items)==1 and ("无" in where or "未设" in where or "absent" in where.lower()),
                      "空房须写明图纸依据")
                checks[key]="无家具 "+where
            else:
                facing=fact(item.get("facing"),key)
                look=fact(item.get("appearance"),key)
                placement=check_pose(ctx,card,key,item)
                checks[key]=placement+"。"+f"{n} 件，{where}，{facing}，{look}。{VIS[state]}"+("，遮挡者 "+by if by else "")
    return checks


def inspect_room(request,row):
    expected=row["room_checks"]
    results=request.get("room_results")
    check(isinstance(results,dict) and results.keys()==expected.keys(),"逐房比例、边界、家具与关联图须逐项审核")
    changes={}
    seen=set()
    furniture={ref+"/"+x["name"].strip():x for ref,items in row["room_card"]["items"].items() for x in items}
    for key,basis in expected.items():
        item=results[key]
        text=words(item.get("observed"),key)
        state=item.get("result")
        check(state in ("pass","fail","unknown") and text not in seen and text!=basis,"逐项填写独立所见 "+key)
        seen.add(text)
        if state!="unknown":
            edit_box(item)
        errors=[]
        if key in furniture and state!="unknown":
            x=furniture[key]
            actual=item.get("visibility")
            check(actual in VIS,"缺少家具实际可见性 "+key)
            if actual=="visible":
                count=item.get("count")
                check(type(count) is int and count>=0,"缺少实际家具数量 "+key)
                if count!=x["count"]:
                    state="fail"
            if actual!=x["visibility"]:
                state="fail"
            elif x["count"] and actual in ("visible","partial"):
                truth=x.get("pose")
                pose_schema(truth,key)
                measured=item.get("pose")
                if actual=="visible":
                    pose_schema(measured,key)
                else:
                    check(isinstance(measured,dict) and measured and measured.keys()<=POSE_FIELDS and
                          all(isinstance(v,str) and v.strip() for v in measured.values()),
                          "部分可见须独立核对可见定位项，无法核对请标 unknown "+key)
                errors=[f"{k}={v}" for k,v in measured.items() if truth[k]!=v]
                if prose_conflict(x["position"]+"，"+x["facing"],text):
                    errors.append("所见与原图方位描述冲突")
                if errors:
                    state="fail"
            elif actual in ("blocked","outside"):
                check(not item.get("pose"),"不可见物件不得填写定位结论 "+key)
                if actual=="blocked" and item.get("by")!=x.get("by"):
                    state="fail"
        if state=="pass":
            fact(text,key)
            compare_claim(basis,text,key)
        else:
            changes["room:"+key]=dict(location=key,expected=basis,observed=text+(" / "+"，".join(errors) if errors else ""),result=state,box=item.get("box"))
    row["room_results"]=results
    return changes


# Directions refer to the signed floor plan. Screen-side rules remain in frame.rules.
POSE_FIELDS={"wall","direction","target","relation","relative_to"}
PLAN_SIDES={"plan_left","plan_right","plan_up","plan_down"}
DIRECTIONS=PLAN_SIDES|{"toward","away","parallel","perpendicular","symmetric"}
RELATIONS=PLAN_SIDES|{"adjacent","opposite","against","centered","aligned","inside","between"}


def furniture_index(card):
    return {ref+"/"+item["name"].strip():item
            for ref,items in card["items"].items() for item in items}


def pose_schema(pose,key):
    check(isinstance(pose,dict) and set(pose)==POSE_FIELDS and
          all(isinstance(v,str) and v.strip()==v and v for v in pose.values()),
          "逐件填写所属墙、朝向、朝向目标、相对位置和参照物 "+key)
    check(pose["direction"] in DIRECTIONS and pose["relation"] in RELATIONS,
          "使用图面方向及规定的相对关系 "+key)
    check((pose["target"]=="none")== (pose["direction"] in PLAN_SIDES|{"symmetric"}),
          "朝向目标与方向类型不符 "+key)
    check(pose["wall"]=="free" or pose["wall"].startswith("object:"),"墙段编号无效 "+key)


def check_pose(ctx,card,key,item):
    pose=item.get("pose")
    pose_schema(pose,key)
    room=key.split("/",1)[0].split(":",1)[1]
    wall=pose["wall"]
    if wall!="free":
        check(ctx["groups"].get(wall)=="wall" and room in ctx["members"].get(wall[7:],[]),
              "所属墙不在本房间 "+key)
    valid={ref for ref in ctx["master"] if ref.startswith(("object:","anchor:","area:"))}
    valid.update(k for k,v in furniture_index(card).items() if v["count"])
    for field in ("target","relative_to"):
        ref=pose[field]
        if field=="target" and ref=="none":
            continue
        check(ref!=key and ref in valid,"参照物须为已登记的其他对象 "+key+" "+field)
    check(not (pose["relation"]=="against" and ctx["groups"].get(pose["relative_to"])=="wall"
               and wall!=pose["relative_to"]),"相对墙与所属墙不一致 "+key)
    return "图面定位 "+str(pose)


def compare_furniture_cards(card,linked):
    a,b=furniture_index(card),furniture_index(linked)
    for ref in card["items"].keys() & linked["items"].keys():
        keys=lambda items:{k for k in items if k.startswith(ref+"/")}
        check(keys(a)==keys(b),"跨机位家具名称或清单不一致 "+ref)
        for k in keys(a):
            check(a[k]["count"]==b[k]["count"] and a[k].get("pose")==b[k].get("pose"),
                  "跨机位家具数量、墙段、朝向或相对位置发生变化 "+k)


def prose_conflict(expected,observed):
    """Only reject explicit opposites. Never infer CAD left from screen left."""
    import re
    clean=lambda s:re.sub(r"\s+","",s)
    a,b=map(clean,(expected,observed))
    if any(w in b for w in ("镜头","画面","屏幕","视角")):
        b="，".join(s for s in re.split("[，。；,;]",b)
                   if not any(w in s for w in ("镜头","画面","屏幕","视角")))
    def wall(s):
        return set(re.findall(r"(?:贴|靠|沿|依)(?:着|在|近)?(?:图面|图纸)?([左右上下])(?:侧|边)?墙",s))
    x,y=wall(a),wall(b)
    if len(x)==len(y)==1 and x!=y:
        return True
    for f,g in ((r"(?:面朝|面向|朝向|正对|朝着|朝|面对)",r"(?:背对着|背对|背向)"),):
        for one,two in ((f,g),(g,f)):
            for target in re.findall(one+r"([\u4e00-\u9fffA-Za-z0-9_-]+)",a):
                if len(target)>=2 and re.search(two+re.escape(target),b):
                    return True
    return False
