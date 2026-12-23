"""Assemble a private, editable draft from records already authorized by the host."""
ALLOWED = {"delivery_format", "annotation_language", "review_detail", "style_tags"}

def build_defaults(owner, project_id, profile, brief):
    if not owner or not project_id:
        raise ValueError("Missing current designer or project")
    if brief.get("owner") != owner or brief.get("project_id") != project_id:
        raise ValueError("Current project context mismatch")
    result = {}
    if profile is not None:
        if profile.get("owner") != owner:
            raise ValueError("Designer profile context mismatch")
        if profile.get("reuse_enabled") is True:
            for key in ALLOWED.intersection(profile.get("preferences", {})):
                result[key] = {"value": profile["preferences"][key], "source":"designer_opt_in"}
    for key in ALLOWED.intersection(brief.get("preferences", {})):
        result[key] = {"value":brief["preferences"][key], "source":"current_project"}
    return result
