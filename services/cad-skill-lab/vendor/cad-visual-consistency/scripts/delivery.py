"""Build and inspect the exact local delivery archive with an independent approved list."""
import quality
import hashlib
import io
from pathlib import Path
from zipfile import BadZipFile, ZIP_STORED, ZipFile

from PIL import Image, ImageDraw, ImageFont
from production import context, digest, good, locked_bird, require, texts, verify_room
from project_tool import check, safe
from review_gate import verify_archive


def contact_sheet(data, names):
    import os
    fonts=Path(os.environ.get("WINDIR","C:/Windows"))/"Fonts"
    candidates=[fonts/"msyh.ttc",fonts/"simhei.ttf",fonts/"simsun.ttc",Path("/System/Library/Fonts/Hiragino Sans GB.ttc")]
    font_file=next((p for p in candidates if p.is_file()),candidates[-1])
    font = ImageFont.truetype(str(font_file),18) if font_file.exists() else ImageFont.load_default()
    sheet = Image.new("RGB",(720,((len(names)+2)//3)*165),"white")
    draw = ImageDraw.Draw(sheet)
    with ZipFile(io.BytesIO(data)) as archive:
        for index, name in enumerate(names):
            with Image.open(io.BytesIO(archive.read(name))) as im:
                im.thumbnail((230,132))
                x,y = (index%3)*240, (index//3)*165
                sheet.paste(im.convert("RGB"),(x,y))
                draw.text((x,y+134),name,fill="black",font=font)
    stream = io.BytesIO()
    sheet.save(stream,format="PNG")
    return stream.getvalue()


def save_identical(path, data):
    try:
        with path.open("xb") as stream:
            stream.write(data)
    except FileExistsError:
        require(path.read_bytes() == data, "Existing release artifact differs")


def deliver(root, project, ledger, ctx, action, req):
    locked_bird(root,ledger,ctx)
    report = check(root)
    require(report["records_ready_for_human_review"], "; ".join(report["errors"]+report["blockers"]))
    expected, sizes, sources = {}, {}, {}
    for view in ctx["views"]:
        current = context(root,view,project)
        quality.bind(root,current,ledger,action,req)
        rows = ledger["rounds"].get(view,[])
        require(rows,"Missing reviewed view "+view)
        row = rows[-1]
        good(root,row,current)
        if view != "birdseye":
            verify_room(root,ledger,current,row)
            bird = locked_bird(root,ledger,current)
            require(row["inputs"].get(bird["file"]) == bird["sha256"],"Wrong approved birdseye reference")
        kind, _, target = view.partition(":")
        outputs = [o for o in project["outputs"] if o["kind"]==kind and
                   (kind=="birdseye" or o.get("target")==target)]
        require(len(outputs)==1 and outputs[0]["sha256"] == row["sha256"],"Incorrect view mapping: "+view)
        name = current["filename"]
        expected[name] = row["sha256"]
        sizes[name] = tuple(row["size"])
        sources[name] = safe(root,row["file"],file=True)
    if action == "pack":
        stream = io.BytesIO()
        with ZipFile(stream,"w",compression=ZIP_STORED) as archive:
            for name,source in sources.items():
                from zipfile import ZipInfo
                archive.writestr(ZipInfo(name), source.read_bytes())
        data = stream.getvalue()
    else:
        require(req["archive"].startswith("handoff/"), "Expected project delivery ZIP")
        data = safe(root,req["archive"],file=True).read_bytes()
    archive_hash = hashlib.sha256(data).hexdigest()
    try:
        errors = verify_archive(io.BytesIO(data),expected,sizes)
    except (BadZipFile,RuntimeError,OSError) as exc:
        errors = ["Unreadable delivery archive: "+str(exc)]
    require(not errors," | ".join(errors))
    if action == "pack":
        archive = "handoff/"+archive_hash+".zip"
        overview = "evidence/"+archive_hash+"-overview.png"
        sheet = contact_sheet(data,expected)
        save_identical(safe(root,overview),sheet)
        save_identical(safe(root,archive),data)
        details = dict(archive=archive,sha256=archive_hash,overview=overview,
                       overview_sha256=hashlib.sha256(sheet).hexdigest(),snapshot=ctx["snapshot"])
        ledger["package"] = details
        return dict(details,status="overview_review_required")
    package = ledger.get("package",{})
    require(all(package.get(k)==req.get(k) for k in ("archive","sha256","overview_sha256","snapshot"))
            and archive_hash==package.get("sha256") and package["snapshot"]==ctx["snapshot"],
            "Review the exact newly built ZIP and overview")
    require(digest(root,package["overview"],"evidence/")==package["overview_sha256"],"Changed overview")
    texts(req,"reviewer","room_mapping_review")
    evidence = digest(root,req["evidence"],"evidence/")
    ledger["release"] = dict(package, reviewer=req["reviewer"], evidence=req["evidence"],
                             evidence_sha256=evidence, room_mapping_review=req["room_mapping_review"])
    return {"status":"eligible_for_delivery","sha256":archive_hash,"archive":package["archive"]}
