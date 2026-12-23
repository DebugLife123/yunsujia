"""Separate an evidence decision from rendering or sending images."""
from collections import Counter
from hashlib import sha256
from io import BytesIO
from zipfile import ZipFile
from PIL import Image

def question_action(source, affects_current_stage=True):
    if source in {"drawing_clear", "customer_confirmed", "delegated_design"}:
        return "record_and_continue"
    if source not in {"unclear", "conflicting", "missing"}:
        raise ValueError("Unknown evidence classification")
    return "ask_once_with_location" if affects_current_stage else "defer"

def image_action(rounds, *, sources_ready):
    """rounds is persisted per view and basis, never per file name.
    Each tuple is (complete artifact digest, object review, full-scene review).
    Caller verifies all cited evidence before constructing these records.
    """
    if not sources_ready:
        return "block_source"
    if len(rounds) > 4:
        return "manual_hold"
    seen=set()
    for i,(digest,local,global_scene) in enumerate(rounds):
        if len(digest)!=64 or any(c not in '0123456789abcdef' for c in digest) or digest in seen:
            return "block_round_evidence"
        seen.add(digest)
        if not {local, global_scene} <= {"pass","fail","unknown"}:
            return "block_round_evidence"
        if "unknown" in (local,global_scene):
            return "block_evidence"
        if (local,global_scene)==("pass","pass"):
            return "eligible_for_stage_check" if i==len(rounds)-1 else "block_round_evidence"
    if len(rounds)==4:
        return "manual_hold"
    return "repair_visible_draft" if rounds else "generate_visible_draft"

def verify_archive(archive, expected, sizes):
    problems=[]
    hashes={}
    pixels={}
    with ZipFile(archive) as z:
        entries=z.infolist()
        if Counter(i.filename for i in entries)!=Counter(expected.keys()):
            problems.append("member list mismatch")
        for info in entries:
            name=info.filename
            if name not in expected:
                continue
            data=z.read(info)
            digest=sha256(data).hexdigest()
            if digest!=expected[name]:
                problems.append(f"{name}: wrong source")
            if digest in hashes:
                problems.append(f"{name}: duplicate of {hashes[digest]}")
            hashes[digest]=name
            with Image.open(BytesIO(data)) as image:
                image.load()
                if image.size!=sizes[name]:
                    problems.append(f"{name}: {image.size} differs from {sizes[name]}")
                rgb=image.convert('RGBA')
                key=(rgb.size,sha256(rgb.tobytes()).digest())
                if key in pixels and digest!=pixels[key]:
                    problems.append(f"{name}: same pixels with different encoding")
                pixels[key]=digest
    return problems

if __name__ == "__main__":
    import argparse
    import json
    from pathlib import Path

    cli = argparse.ArgumentParser(description="Verify the actual client ZIP against independently approved room images and sizes.")
    cli.add_argument("archive", type=Path)
    cli.add_argument("approved_manifest", type=Path)
    args = cli.parse_args()
    approved = json.loads(args.approved_manifest.read_text(encoding="utf-8"))
    if not approved or not isinstance(approved, dict):
        cli.error("Empty or invalid release list")
    digests = {name: item["sha256"] for name, item in approved.items()}
    sizes = {name: tuple(item["size"]) for name, item in approved.items()}
    findings = verify_archive(args.archive, digests, sizes)
    print(json.dumps({"archive_checks_only": True, "blockers": findings}, ensure_ascii=False, indent=2))
    raise SystemExit(2 if findings else 0)


def room_retry(differences):
    """A local appearance defect can use the old pixels. Geometry cannot."""
    if not differences:
        return None
    if any(d.get("result")=="unknown" for d in differences.values()):
        return "hold"
    if all(k.startswith("style:") or k=="review:local" or
           (k=="field-rejection" and d.get("category")=="appearance")
           for k,d in differences.items()):
        return "repair"
    return "regenerate"
