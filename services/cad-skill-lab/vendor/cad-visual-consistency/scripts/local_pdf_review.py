"""Local single-page PDF evidence reader. Coordinates reference the displayed PDF page."""
import argparse
from portable import exclusive
import platform
import hashlib
import io
import json
import subprocess
import tempfile
from pathlib import Path
from PIL import Image, __version__ as pillow_version
from project_tool import safe, root_path, read_json, atomic_json, digest_file
from recognition_guard import signature


def original_box(box, ccw):
    x0, y0, x1, y1 = box
    return [1-y1, x0, 1-y0, x1] if ccw else list(box)


def recognize(reader,path):
    if reader is not None:
        return json.loads(subprocess.check_output([str(reader),str(path)]))
    from rapidocr_onnxruntime import RapidOCR
    import numpy as np
    if not hasattr(recognize,"engine"):
        recognize.engine=RapidOCR()
    with Image.open(path) as im:
        w,h=im.size
        lines,_=recognize.engine(np.array(im.convert("RGB"))[:,:,::-1].copy())
    result=[]
    for quad,text,score in lines or []:
        x,y=zip(*quad)
        result.append(dict(text=text,confidence=float(score),
                           box=[float(min(x)/w),float(min(y)/h),float(max(x)/w),float(max(y)/h)]))
    return result


def read_tiles(im, reader, ccw):
    w, h = im.size
    records = []
    with tempfile.TemporaryDirectory() as tmp:
        tile = Path(tmp)/"tile.png"
        for i in range(3):
            for j in range(3):
                left, top = max(0,i*w//3-100), max(0,j*h//3-100)
                right, bottom = min(w,(i+1)*w//3+100), min(h,(j+1)*h//3+100)
                im.crop((left,top,right,bottom)).save(tile)
                for row in recognize(reader,tile):
                    x0,y0,x1,y1 = row["box"]
                    box=[(left+x0*(right-left))/w,(top+y0*(bottom-top))/h,
                         (left+x1*(right-left))/w,(top+y1*(bottom-top))/h]
                    records.append(dict(text=row["text"],tile=[i,j],review_box=box,pdf_display_box=original_box(box,ccw)))
    return records


class ProjectOCR:
    def __init__(self, root, source_hash, reader, ccw):
        self.root = root
        self.calls = 0
        self.hits = 0
        if root:
            project = read_json(root, "state/project.json")
            self.folder = "state/pdf-review-cache"
            safe(root, self.folder).mkdir(exist_ok=True)
            if reader is None:
                import pypdfium2
                import importlib.metadata
                self.key=signature([project["project_id"],source_hash,ccw,digest_file(Path(__file__)),
                                    pillow_version,str(pypdfium2.PYPDFIUM_INFO),
                                    importlib.metadata.version("rapidocr-onnxruntime")])
                return
            renderer = subprocess.run(["pdftoppm", "-v"], capture_output=True, check=True)
            self.key = signature([project["project_id"], source_hash, ccw, digest_file(reader),
                                  digest_file(Path(__file__)), pillow_version, platform.version(),
                                  (renderer.stdout + renderer.stderr).decode()])

    def fetch(self, operation, cost, compute):
        if not self.root:
            self.calls += cost
            return compute()
        key = signature([self.key, operation])
        name = f"{self.folder}/{key}.json"
        lock = safe(self.root, f"{self.folder}/{key}.lock")
        with exclusive(lock):
            path = safe(self.root, name)
            if path.exists():
                try:
                    entry = json.loads(path.read_text(encoding="utf-8-sig"))
                    rows = entry["rows"]
                    if entry["checksum"] == signature([key, rows]):
                        self.hits += cost
                        return rows
                except (ValueError, KeyError, TypeError):
                    pass
            rows = compute()
            self.calls += cost
            atomic_json(self.root, name, {"rows":rows, "checksum":signature([key, rows])})
            return rows


def read_page(source, out, reader, ccw, regions=(), project=None):
    if project:
        project = root_path(project)
        source = safe(project, source.absolute().relative_to(project).as_posix(), file=True)
        if not source.is_relative_to(project/"inputs"):
            raise ValueError("Use a PDF from this project's inputs")
        out = safe(project, out.absolute().relative_to(project).as_posix())
        if not out.is_relative_to(project/"evidence"):
            raise ValueError("Use a new output under this project's evidence")
    if out.exists():
        raise ValueError("Use a new evidence output directory")
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as stage:
        tmp = Path(stage)/"review"
        tmp.mkdir()
        result = build_review(source, tmp, reader, ccw, regions, project)
        tmp.rename(out)
    return result


def build_review(source, out, reader, ccw, regions, project):
    pdf = source.read_bytes()
    source_hash = hashlib.sha256(pdf).hexdigest()
    cache = ProjectOCR(project, source_hash, reader, ccw)
    image = None

    def page():
        nonlocal image
        if image is None:
            if reader is None:
                import pypdfium2
                with pypdfium2.PdfDocument(pdf) as doc:
                    if len(doc)!=1:
                        raise ValueError("仅处理单页 PDF")
                    sheet=doc[0]
                    image=sheet.render(scale=4600/max(sheet.get_size())).to_pil().convert("RGB")
                if ccw:
                    image=image.transpose(Image.Transpose.ROTATE_90)
                return image
            raw = subprocess.check_output(["pdftoppm", "-f", "1", "-l", "1", "-singlefile",
                                           "-scale-to", "4600", "-png", "-"], input=pdf)
            image = Image.open(io.BytesIO(raw))
            if ccw:
                image = image.transpose(Image.Transpose.ROTATE_90)
        return image

    def tiled_read():
        im = page()
        return {"pixels":list(im.size), "records":read_tiles(im, reader, ccw)}

    tiles = cache.fetch("tiles", 9, tiled_read)
    records = tiles["records"]
    w, h = tiles["pixels"]
    targeted=[]
    for x,y,radius in regions:
        if not (0 <= x <= 1 and 0 <= y <= 1 and 0 < radius <= .5):
            raise ValueError("Invalid region in review-page coordinates")
        left,top=max(0,round((x-radius)*w)),max(0,round((y-radius)*h))
        right,bottom=min(w,round((x+radius)*w)),min(h,round((y+radius)*h))
        if left >= right or top >= bottom:
            raise ValueError("Empty region")
        crop=page().crop((left,top,right,bottom)).resize(((right-left)*2,(bottom-top)*2))
        path=out/("region-%d.png" % (len(targeted)+1))
        crop.save(path)
        bounds=[left/w,top/h,right/w,bottom/h]
        reads=cache.fetch(["region",left,top,right,bottom], 1,
                          lambda: recognize(reader,path))
        targeted.append(dict(region=[x,y,radius],pdf_display_region=original_box(bounds,ccw),
                             image=path.name,readings=reads,coordinate_space="crop"))
    unique=[]
    for row in records:
        if not any(row["text"]==other["text"] and all(abs(a-b)<.003 for a,b in zip(row["review_box"],other["review_box"])) for other in unique):
            unique.append(row)
    result=dict(page=1,source_sha256=source_hash,
                review_ccw=ccw,review_pixels=[w,h],ocr_calls=cache.calls,cached_ocr_calls=cache.hits,raw_tile_observations=records,unique_text_boxes=unique,regional_checks=targeted)
    (out/"local-result.json").write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding="utf-8")
    return result


if __name__ == "__main__":
    arg=argparse.ArgumentParser(description=__doc__)
    arg.add_argument("source",type=Path)
    arg.add_argument("output",type=Path)
    arg.add_argument("--reader",type=Path,help="Optional Swift reader; default is local RapidOCR")
    arg.add_argument("--review-ccw",type=int,choices=[0,90],required=True)
    arg.add_argument("--project", type=Path, help="Use this project’s inputs, evidence and private OCR cache")
    arg.add_argument("--region", type=float, nargs=3, action="append", default=[],
                     metavar=("X","Y","R"), help="Reread an evidence region of the upright review page")
    a=arg.parse_args()
    if a.reader is None:
        read_page(a.source,a.output,None,a.review_ccw,a.region,a.project)
        raise SystemExit(0)
    info=subprocess.check_output(["pdfinfo",str(a.source)],text=True)
    if not any(line.startswith("Pages:") and line.split()[-1]=="1" for line in info.splitlines()):
        arg.error("only single-page PDFs supported by this reader")
    read_page(a.source,a.output,a.reader.resolve(),a.review_ccw,a.region,a.project)
