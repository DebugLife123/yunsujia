"""Offline environment and CAD reference smoke check. No API requests."""
import os,sys,platform,importlib.util,json,tempfile
from pathlib import Path

def diagnose():
    import PIL,pypdfium2,quality,production,delivery,relay,layout_brief,local_pdf_review
    from PIL import Image
    from portable import exclusive
    if quality.VERSION!="1.5.13":
        raise ValueError("分支版本不符")
    with tempfile.TemporaryDirectory() as t:
        root=Path(t).resolve()/"中文 路径"
        (root/"state").mkdir(parents=True)
        with exclusive(root/"state/production.lock"):
            Image.new("RGB",(180,120),"white").save(root/"平面图.pdf")
            Image.new("RGB",(160,100),"tan").save(root/"全屋.png")
            out=layout_brief.room_images(root,"平面图.pdf","全屋.png",
                                        {"cad_box":[.1,.2,.8,.9],"bird_box":[.2,.2,.8,.8]},1)
            if len(out)!=4:raise ValueError("图像数量异常")
            for f in out.values():
                with Image.open(root/f) as im: im.verify()
    try:
        relay.settings()
        configured=True
    except ValueError:
        configured=False
    ocr="optional_not_installed"
    if importlib.util.find_spec("rapidocr_onnxruntime"):
        from rapidocr_onnxruntime import RapidOCR
        ocr="imported_not_scored"
    return dict(branch=quality.VERSION,os=platform.system(),python=platform.python_version(),
                pillow=PIL.__version__,pdfium=str(pypdfium2.PYPDFIUM_INFO),local_reference_test="passed",
                lock="msvcrt" if os.name=="nt" else "fcntl",ocr=ocr,
                relay_configured=configured,credential_present=bool(os.getenv("CAD_IMAGE_API_KEY")),
                network_calls=0,live_render="untested")

if __name__=="__main__":
    try:print(json.dumps(diagnose(),ensure_ascii=False,indent=2))
    except Exception as e:
        print("自检失败",type(e).__name__,str(e))
        sys.exit(2)
