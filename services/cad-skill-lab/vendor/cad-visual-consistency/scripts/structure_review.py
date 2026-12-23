"""Consistency checks for a reviewed single-page residential structure inventory."""
import math

def point(p):
    return isinstance(p,list) and len(p)==2 and all(type(v) in (int,float) and math.isfinite(v) and 0<=v<=1 for v in p)

def distance(p,a,b):
    dx,dy=b[0]-a[0],b[1]-a[1]
    u=max(0,min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy)))
    return math.hypot(p[0]-a[0]-u*dx,p[1]-a[1]-u*dy)

def audit(objects,review):
    byid={o["id"]:o for o in objects}
    messages=[]
    for o in objects:
        kind=o["kind"]
        if kind=="wall":
            path=o.get("path")
            if not isinstance(path,list) or len(path)<2 or not all(point(v) for v in path) or any(a==b for a,b in zip(path,path[1:])):
                messages.append(o["id"]+": missing/invalid wall trace")
        if kind not in ("door","window","opening"):
            continue
        wall=byid.get(o.get("wall_id"))
        if not wall or wall["kind"]!="wall" or wall["page"]!=o["page"]:
            messages.append(o["id"]+": unresolved wall reference")
        else:
            path=wall.get("path",[])
            if isinstance(path,list) and all(point(v) for v in path):
                ds=[distance(o["xy"],a,b) for a,b in zip(path,path[1:]) if a!=b]
                if not ds or min(ds)>.012:
                    messages.append(o["id"]+": opening outside recorded wall trace")
        sides=o.get("sides")
        if not isinstance(sides,list) or len(sides)!=2 or any(not isinstance(v,str) for v in sides) or sides[0]==sides[1] or any(v!="outside" and (v not in byid or byid[v]["kind"]!="room" or byid[v]["page"]!=o["page"]) for v in sides):
            messages.append(o["id"]+": unverified adjoining spaces")
    if not isinstance(review,dict) or review.get("scope")!="whole_plan" or not review.get("reviewer"):
        messages.append("Whole-plan inventory review pending")
        return messages
    for kind in ("room","wall","door","window"):
        expected=review.get("expected",{}).get(kind)
        actual={o["id"] for o in objects if o["kind"]==kind}
        if not isinstance(expected,list) or not all(isinstance(v,str) for v in expected) or len(set(expected))!=len(expected) or set(expected)!=actual:
            messages.append(kind+": reviewed inventory does not match")
        elif not actual and (kind in ("wall","room") or not review.get("absence_evidence",{}).get(kind)):
            messages.append(kind+": missing coverage evidence")
    return messages
