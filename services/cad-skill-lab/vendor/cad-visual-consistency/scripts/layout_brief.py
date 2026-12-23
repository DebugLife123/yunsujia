"""Compile a view from the confirmed recognition inventory. No rendering backend."""
import json


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def words(value, label):
    check(isinstance(value, str) and value.strip(), "请核实 " + label)
    return value.strip()


def compile_inventory(objects, house, spec, view):
    check(isinstance(house, dict), "补录同版 answers.json 的 whole_house 全屋清单")
    by_id = {o["id"]: o for o in objects}
    rooms = {k for k, o in by_id.items() if o["kind"] == "room"}
    areas = house.get("rooms")
    check(isinstance(areas, dict) and set(areas) == rooms and rooms, "逐区清单与已签认房间不一致")
    scope = rooms if view == "birdseye" else spec.get("layout_rooms")
    if view != "birdseye":
        check(isinstance(scope, list) and scope and all(isinstance(k,str) and k in rooms for k in scope),
              "为分室机位指定原清单中的 layout_rooms")
    scope = set(scope)
    master = {}
    visible = {}
    def record(key, location, expected, applies):
        item = {"location": location, "expected": expected}
        master[key] = item
        if view == "birdseye" or applies:
            visible[key] = item

    record("outline", "全屋外轮廓", words(house.get("outline"), "外轮廓及原图位置"), False)
    members = house.get("members")
    check(isinstance(members,dict) and set(members) == set(by_id)-rooms, "每个构件需归属原图空间")
    for key in sorted(by_id):
        o = by_id[key]
        loc = f"第{o['page']}页 {o['xy']} {key}"
        owners = [key] if key in rooms else members[key]
        check(isinstance(owners,list) and owners and all(r in rooms or r=="outside" for r in owners),
              "构件归属不明 " + key)
        data = {k:v for k,v in o.items() if k not in ("id","page","xy")}
        if o["kind"] in ("opening","door","window","stair_access"):
            sides = o.get("sides")
            check(isinstance(sides,list) and len(sides)==2 and sides[0]!=sides[1] and
                  set(sides)==set(owners), "开口两侧不一致 "+key)
            if o["kind"]=="opening":
                wall=by_id.get(o.get("wall_id"))
                check(wall and wall["kind"]=="wall" and wall["page"]==o["page"], "通口所属墙待核 "+key)
        record("object:"+key,loc,json.dumps(data,ensure_ascii=False,sort_keys=True),scope.intersection(owners))
    for edge in objects:
        if edge["kind"] in ("door","window","opening","stair_access"):
            left,right=edge["sides"]
            for owner,other in ((left,right),(right,left)):
                check(owner=="outside" or other in areas[owner].get("adjacent",[]),
                      "开口两侧与已确认相邻清单不符 "+edge["id"])
    for key,area in sorted(areas.items()):
        check(isinstance(area,dict), "房间资料不完整 "+key)
        usage=words(area.get("use"), key+" 用途")
        adjacency=area.get("adjacent")
        check(isinstance(adjacency,list) and key not in adjacency and
              all(k in rooms or k=="outside" for k in adjacency), "相邻空间待核 "+key)
        for neighbor in adjacency:
            if neighbor in rooms:
                check(key in areas[neighbor].get("adjacent",[]),"相邻关系不对称 "+key+"/"+neighbor)
        route=area.get("route")
        start=area.get("from","outside")
        check(isinstance(route,list) and route and (start=="outside" or start in rooms) and start!=key,
              "缺少实际通行路径 "+key)
        current=start
        for edge_id in route:
            edge=by_id.get(edge_id)
            check(edge and edge["kind"] in ("door","opening","stair_access") and current in edge["sides"],
                  "路径没有对应的已核实通口 "+key)
            dest=next(k for k in edge["sides"] if k!=current)
            if dest in rooms:
                check(current in areas[dest]["adjacent"],"路径与相邻空间不符 "+key)
            current=dest
        check(current==key,"路径未到达 "+key)
        for field in ("balcony","fixed","direction"):
            words(area.get(field),key+" "+field+"（没有时注明原图依据）")
        desc=f"{usage}；相邻 {adjacency}；从 {start} 依次经 {route} 进入；方向 {area['direction']}；阳台 {area['balcony']}；固定家具 {area['fixed']}"
        record("area:"+key,key,desc,key in scope)
    for fact,entry in sorted(house.get("constraints",{}).items()):
        check(isinstance(entry,dict) and entry.get("room") in rooms,"约束缺对应房间 "+fact)
        status=entry.get("status")
        check(status in ("confirmed","pending","unverifiable"),"须先核实确认状态 "+fact)
        applies=entry["room"] in scope or view=="birdseye"
        check(status=="confirmed" or (not entry.get("affects_layout",True) and not applies),
              "须先核实 " + fact + " " + str(entry.get("location","")))
        if status!="confirmed":
            continue
        record("constraint:"+fact,words(entry.get("location"),fact+" 原图定位"),
               words(entry.get("expected"),fact+" 确认值"),entry["room"] in scope)
    return master,visible


def render_prompt(ctx, view, previous):
    import spatial
    lines=spatial.prompt(ctx)+["建筑结构（优先）：依原图和以下已确认全屋清单，不增删墙、门窗、通道或固定家具。"]
    for key,item in ctx["checklist"].items():
        lines.append(f"{key} | {item['location']} | {item['expected']} | 已核要点 {item.get('verified_value','')}")
    lines.extend([f"当前机位 {view}：{ctx['camera']}；规格 {ctx['output_format']}。仅表现实际可见部分。",
                  *[f"{key} | {value}" for key,value in sorted(ctx["source_checks"].items())],
                  "材质、色彩、灯光和软装：按下列已批准风格资料；其中与已确认结构冲突的造型不采用。",
                  ctx["style_text"]])
    if view.startswith("room:"):
        lines.append("首要结构参考为目标空间 CAD 局部，第二张局部鸟瞰只供材质与布局；全图只供邻接索引。"
                     "相机须落在工单指定的真实墙段或开口，沿给定朝向看向主体，以室内人眼高度水平构图。"
                     "复核先判断站位、朝向和应见范围；整屋去顶、俯视、轴测、错房一律按机位错误重新构图，不以错图为局修底图。")
    if previous:
        changes=dict(previous.get("differences",{}))
        conflict=previous.get("baseline_conflict")
        if conflict:
            changes["baseline"]={k:conflict[k] for k in ("location","expected","observed")}
        check(changes,"旧候选缺少集中差异记录，请先按原图核查")
        lines.append("集中局修以下已定位偏差，按应有状态修复。观察记录仅描述候选偏差。")
        for key,item in changes.items():
            lines.append(f"{key} | {item['location']} | 应有 {item['expected']} | 实际 {item['observed']} | 改动范围 {item.get('box','依据已绑定底图')}")
        if previous.get("protection_issue"):
            lines.append("先从本轮 protection.protect_file 所指的未损坏底图恢复范围外像素。")
        lines.append("保护上述范围外的原像素与设计，锁定机位、构图和画幅。修后逐区全检。")
    lines.append("最后核对原 CAD。物体被实墙、门框或前景挡住时保留遮挡。视角无法展示时宁可不画，禁止以造型、材质或采光为由移墙、改洞、挪动家具。")
    return "\n".join(lines)


def inspect(checklist, results):
    check(isinstance(results,dict) and results.keys()==checklist.keys(),"须逐区复检全部指定项目")
    out={}
    for key,expected in checklist.items():
        item=results[key]
        check(isinstance(item,dict) and item.get("result") in ("pass","fail","unknown"),"复检状态无效 "+key)
        observed=words(item.get("observed"),key+" 实际观察")
        if item["result"]!="pass":
            out[key]={**expected,"observed":observed,"result":item["result"]}
            if item["result"]=="fail":
                out[key]["box"]=edit_box(item)
    return out


def edit_box(item):
    box=item.get("box")
    check(isinstance(box,list) and len(box)==4 and
          all(type(v) in (float,int) and 0<=v<=1 for v in box) and
          box[0]<box[2] and box[1]<box[3], "为每项可修偏差定位原候选中的矩形范围")
    return box


def check_protection(root, row, candidate):
    from PIL import Image, ImageChops, ImageDraw
    from project_tool import safe, digest_file
    from math import floor, ceil
    path=safe(root,row["protect_file"],file=True)
    check(digest_file(path)==row["protect_hash"],"局修保护底图已变化")
    with Image.open(path) as before, Image.open(candidate) as after:
        if before.size!=after.size:
            # A recorded format correction requires all other review results again.
            if row.get("correct_format") and [0,0,1,1] in row["edit_boxes"]:
                return None
            return "候选尺寸已变，保护区无法对齐"
        w,h=before.size
        mask=Image.new("L",(w,h))
        pen=ImageDraw.Draw(mask)
        for x0,y0,x1,y1 in row["edit_boxes"]:
            pen.rectangle((floor(w*x0),floor(h*y0),ceil(w*x1)-1,ceil(h*y1)-1),fill=255)
        diff=ImageChops.difference(before.convert("RGBA"),after.convert("RGBA"))
        changed=diff.getchannel(0)
        for ch in diff.split()[1:]:
            changed=ImageChops.lighter(changed,ch)
        if ImageChops.subtract(changed,mask).getbbox():
            return "允许修改范围外的像素变化"
        if not ImageChops.multiply(changed,mask).getbbox():
            return "允许范围内没有像素修改"
    return None


def room_images(root, source, bird, card, page):
    """Deterministic crops of signed sources. Never edit a candidate."""
    from io import BytesIO
    from hashlib import sha256
    from PIL import Image, ImageOps
    from project_tool import safe, digest_file

    def save(im):
        buf=BytesIO()
        im.save(buf,format="PNG")
        data=buf.getvalue()
        key=sha256(data).hexdigest()
        name="state/room-ref-"+key+".png"
        path=safe(root,name)
        if not path.exists():
            with path.open("xb") as stream:
                stream.write(data)
        check(digest_file(path)==key,"参考图缓存改变")
        return name

    def crop(im,key):
        box=edit_box({"box":card[key]})
        rect=tuple(round(x*n) for x,n in zip(box,im.size*2))
        a,b,c,d=rect
        check(c>a and d>b and rect!=(0,0,*im.size),key+" 需提供非空房间局部")
        return save(im.crop(rect))

    path=safe(root,source,file=True)
    if path.suffix.lower()==".pdf":
        try:
            import pypdfium2
        except ImportError as exc:
            raise ValueError("PDF 逐房出图需要 pypdfium2，请在当前 Python 环境安装") from exc
        with pypdfium2.PdfDocument(str(path)) as doc:
            check(1<=page<=len(doc),"原图页码超出范围")
            sheet=doc[page-1]
            cad=sheet.render(scale=3200/max(sheet.get_size())).to_pil().convert("RGB")
    else:
        check(page==1,"多页底图请使用 PDF")
        with Image.open(path) as im:
            cad=ImageOps.exif_transpose(im).convert("RGB")
    if bird is None:
        return {"cad":save(cad)}
    with Image.open(safe(root,bird,file=True)) as im:
        return dict(cad_detail=crop(cad,"cad_box"),bird_detail=crop(im,"bird_box"),
                    cad=save(cad),bird=bird)
