"""Version-bound clarification questions and explicitly scoped provider answers."""
import re
from recognition_guard import signature

HESITATION = re.compile(r"好像|似乎|大概|可能是|应该是|猜的|不清楚|不确定|说不准|记不清|先猜|也许|暂时不知|看不清|待核实|[?？]|\b(?:maybe|unsure|probably|not sure)\b", re.I)



CUSTOM = "其他／补充说明（可自行填写）"
UNSURE = "暂不确定"
CHECK = "请提供或指明此处的同版图例、局部图或设计说明"
RESERVED = {CUSTOM, UNSURE, CHECK, "其他", "补充说明"}


def answer_options(issue):
    choices = issue.get("options", [])
    if not isinstance(choices, list):
        raise ValueError("options must be a list")
    choices = list(dict.fromkeys(x.strip() for x in choices
                                if isinstance(x, str) and x.strip() and x.strip() not in RESERVED))
    preferred = issue.get("recommended_option")
    basis = issue.get("recommendation_basis")
    if preferred in choices and isinstance(basis, str) and basis.strip():
        choices.remove(preferred)
    else:
        preferred = CHECK
        basis = "现有依据不足以优先判定一种图纸含义。"
    return {"options":[preferred, *choices, UNSURE, CUSTOM], "recommended_option":preferred,
            "recommendation_basis":basis, "free_text_option":CUSTOM}


def scope(issue):
    fields = ("legend_ref", "symbol_key", "observation")
    if (type(issue.get("page")) is int and issue["page"] > 0
            and all(isinstance(issue.get(k), str) and issue[k].strip()
                    for k in (*fields, "location"))):
        return (issue["page"], *(issue[k] for k in fields), issue.get("reason"), issue.get("impact"))
    return None


def member(issue):
    fields = ("id", "page", "location", "legend_ref", "symbol_key", "observation",
              "reason", "impact", "severity", "xy")
    return {"issue_id": issue["id"], "anchor": signature({k: issue.get(k) for k in fields})}


def current(reply, source, run_id):
    return (isinstance(reply, dict) and reply.get("status") == "confirmed"
            and reply.get("source_sha256") == source and reply.get("run_id") == run_id
            and str(reply.get("meaning", "")).strip() not in RESERVED
            and not HESITATION.search(str(reply.get("meaning", "")))
            and all(isinstance(reply.get(k), str) and reply[k].strip()
                    for k in ("provider_ref", "meaning", "basis")))


def review_state(issues, answers, source, run_id, role, project_id, active=None):
    singles = answers.get("provider_replies", {})
    shared = answers.get("card_replies", [])
    if not isinstance(singles, dict) or not isinstance(shared, list):
        raise ValueError("Invalid provider answers")
    by_id = {issue["id"]: issue for issue in issues}
    if len(by_id) != len(issues):
        raise ValueError("Duplicate issue ID")
    matches = {}
    prior_matches = {}
    for reply in shared:
        if (not isinstance(reply, dict) or reply.get("project_id") != project_id
                or not reply.get("run_id") or not current(reply, source, reply["run_id"])):
            continue
        entries = reply.get("members")
        if not isinstance(entries, list) or not entries:
            continue
        selected = [by_id.get(e.get("issue_id")) if isinstance(e, dict) else None for e in entries]
        if any(not i or not i.get("location") or not i.get("observation") or member(i) != e
               for i, e in zip(selected, entries)):
            continue
        if len(selected) > 1 and (any(not scope(i) or i["status"] == "conflict" for i in selected)
                                  or len({scope(i) for i in selected}) != 1):
            continue
        for issue in selected:
            target = matches if reply["run_id"] == run_id else prior_matches
            target.setdefault(issue["id"], []).append(reply)
    pending, awaiting = [], []
    for issue in (issues if active is None else active):
        key = issue["id"]
        if (issue.get("resolution") == "drawing_clear" and issue.get("status") == "resolved"
                and issue.get("reviewer") and issue.get("evidence") and issue.get("location")):
            continue
        replies = matches.get(key, [])[:]
        single = singles.get(key, {})
        local_reply = isinstance(single, dict) and single.get("project_id", project_id) == project_id
        if local_reply and current(single, source, run_id):
            replies.append(single)
        elif local_reply and single.get("run_id") and current(single, source, single["run_id"]):
            prior_matches.setdefault(key, []).append(single)
        meanings = {r["meaning"].strip() for r in replies}
        conflict = issue["status"] == "conflict" or len(meanings) > 1
        if not replies and key in prior_matches and not conflict:
            awaiting.append(key)
            continue
        if len(meanings) == 1:
            if issue["status"] != "resolved" or not issue.get("reviewer") or not issue.get("evidence"):
                awaiting.append(key)
            continue
        where = issue.get("location") or "位置待标注"
        symbol = issue.get("observation") or "待核对标识"
        if role == "designer":
            prompt = f"{where}的「{symbol}」在本版图纸采用什么图例或做法？请注明适用区域，可附同版详图。"
        else:
            prompt = f"请看{where}圈出的「{symbol}」，它在您提供的图中表示什么？可以直接说明、补一张局部图，或选择暂不确定。"
        pending.append({"issue_id":key, "location":where, "observation":symbol, "question":prompt, **answer_options(issue),
                        "reason":issue.get("reason"), "impact":issue.get("impact"), "conflict":conflict})
    return pending, awaiting


def cards(issues, questions, role):
    by_id = {i["id"]: i for i in issues}
    grouped = {}
    locate = []
    for q in questions:
        issue = by_id[q["issue_id"]]
        if not issue.get("location") or not issue.get("observation"):
            locate.append(issue["id"])
            continue
        group = None if q["conflict"] else scope(issue)
        card = grouped.setdefault(group or issue["id"], {"question":q["question"], "positions":[]})
        card["positions"].append(dict(member(issue), options=q["options"], recommended_option=q["recommended_option"],
                                      recommendation_basis=q["recommendation_basis"], free_text_option=CUSTOM, location=q["location"], reason=q["reason"],
                                      impact=q["impact"], page=issue.get("page"), xy=issue.get("xy")))
        if len(card["positions"]) > 1:
            wording = "采用什么图例或做法" if role == "designer" else "在您的图纸里表示什么"
            card["question"] = f"请核对列出的「{q['observation']}」{wording}？请勾选含义相同的位置，其余可分别说明或选暂不确定。"
    return {"cards":list(grouped.values()), "needs_location":locate}


def stage_issues(issues, project, stage):
    if stage is None:
        return issues, []
    requested = project["requested_outputs"]
    stages = {"birdseye"} | {"room:"+r for r in requested["rooms"]} | {"panorama:"+r for r in requested["panoramas"]}
    if stage not in stages:
        raise ValueError("Unknown requested view: " + stage)
    active, deferred = [], []
    for issue in issues:
        targets = issue.get("required_for")
        if (issue.get("severity") == "noncritical" and issue.get("defer_reason")
                and isinstance(targets, list) and targets and set(targets) <= stages
                and stage not in targets):
            deferred.append(issue["id"])
        else:
            active.append(issue)
    return active, deferred
