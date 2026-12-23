"""Merge the overlay into an export copy of the drawing."""
import json
import sys
from pathlib import Path

import ezdxf
from ezdxf import bbox, xref
from ezdxf.lldxf.const import VSF_LOCK_ZOOM
from ezdxf.math import Z_AXIS

PLANAR_TYPES = {"LINE", "ARC", "CIRCLE", "ELLIPSE", "LWPOLYLINE", "POLYLINE"}


def default_normal(entity):
    return not entity.dxf.is_supported("extrusion") or entity.dxf.get("extrusion", Z_AXIS) == Z_AXIS


def supported_insert(insert, drawing, ancestors=frozenset()):
    """Keep instances with attributes or content the plan editor cannot reproduce."""
    name = insert.dxf.name
    key = name.casefold()
    if key in ancestors or insert.attribs or insert.has_extension_dict:
        return False
    block = drawing.blocks.get(name)
    if block is None or len(block) == 0 or block.block.is_xref or block.block.is_xref_overlay:
        return False
    for entity in block:
        entity_type = entity.dxftype()
        if entity_type not in PLANAR_TYPES and entity_type != "INSERT":
            return False
        layer = drawing.layers.get(entity.dxf.layer) if entity.dxf.layer in drawing.layers else None
        if (entity.dxf.get("invisible", 0) or not default_normal(entity)
                or (layer is not None and (layer.is_off() or layer.is_frozen()))):
            return False
        if entity_type == "INSERT" and not supported_insert(entity, drawing, ancestors | {key}):
            return False
    return True


def remaining_polyline_runs(count, closed, removed):
    edge_count = count if closed else count - 1
    if not all(0 <= edge < edge_count for edge in removed):
        raise ValueError("CANVAS_SOURCE_MISMATCH")
    # Start just after a removed edge so a retained closed run can span vertex zero.
    start = (min(removed) + 1) % count if closed else 0
    run = []
    for step in range(edge_count):
        edge = (start + step) % count
        if edge in removed:
            if run:
                yield run
                run = []
        else:
            if not run:
                run = [edge]
            run.append((edge + 1) % count)
    if run:
        yield run


def replace_insert(drawing, layout, entity, sources):
    by_cell = {}
    for source in sources:
        path = source.get("within")
        if not path and source["type"] != "INSERT":
            raise ValueError("CANVAS_SOURCE_MISMATCH")
        cell = path[0].get("cell") if path else source.get("cell")
        by_cell.setdefault(cell, []).append(source)
    if any(any(source.get("within") for source in group) and any(not source.get("within") for source in group)
           for group in by_cell.values()):
        raise ValueError("CANVAS_SOURCE_MISMATCH")
    if entity.attribs or entity.has_extension_dict:
        return

    rows, columns = entity.dxf.row_count, entity.dxf.column_count
    if rows == columns == 1:
        if set(by_cell) != {None}:
            raise ValueError("CANVAS_SOURCE_MISMATCH")
        if sources[0].get("within"):
            replace_nested_sources(drawing, entity, sources)
        elif supported_insert(entity, drawing):
            layout.delete_entity(entity)
        return

    if rows * columns != entity.mcount or any(cell is None or cell >= entity.mcount for cell in by_cell):
        raise ValueError("CANVAS_SOURCE_MISMATCH")
    whole_cells = {cell for cell, group in by_cell.items() if not group[0].get("within")}
    if whole_cells and not supported_insert(entity, drawing):
        if len(whole_cells) == len(by_cell):
            return
        whole_cells.clear()
    # multi_insert uses the same row-major order and rotation as the preview.
    for cell, instance in enumerate(entity.multi_insert()):
        if cell in whole_cells:
            continue
        layout.add_entity(instance)
        group = by_cell.get(cell)
        if group and group[0].get("within"):
            replace_nested_sources(drawing, instance, group)
    layout.delete_entity(entity)


def group_sources(replacements):
    by_handle = {}
    for source in replacements:
        path = source.get("within")
        handle = path[0]["handle"] if path else source["handle"]
        by_handle.setdefault(handle, []).append(source)
    return by_handle


def replace_nested_sources(drawing, insert, sources):
    if (insert.dxf.row_count != 1 or insert.dxf.column_count != 1
            or insert.attribs or insert.has_extension_dict or not default_normal(insert)):
        return
    block = drawing.blocks.get(insert.dxf.name)
    if block is None or block.block.is_xref or block.block.is_xref_overlay or block.block_record.has_extension_dict:
        return

    children = group_sources([{**source, "within": source["within"][1:]} for source in sources])
    prefix = f"JYZ_EDIT_{insert.dxf.handle}"
    name = prefix
    number = 2
    while name in drawing.blocks:
        name = f"{prefix}_{number}"
        number += 1
    edited = drawing.blocks.new(name, base_point=block.block.dxf.base_point, dxfattribs={"layer": block.block.dxf.layer})
    tracked = {}
    for entity in block:
        descendant = entity.copy()
        edited.add_entity(descendant)
        if entity.dxf.handle:
            tracked[entity.dxf.handle.upper()] = descendant
    apply_replacements(drawing, edited, children, tracked)
    insert.dxf.name = edited.name


def apply_replacements(drawing, layout, by_handle, tracked):
    for handle, sources in by_handle.items():
        entity = tracked.get(handle)
        if entity is None:
            raise ValueError("CANVAS_SOURCE_MISMATCH")
        entity_type = entity.dxftype()
        if entity_type != "INSERT" and any(source.get("within") or source["type"] != entity_type for source in sources):
            raise ValueError("CANVAS_SOURCE_MISMATCH")
        if not default_normal(entity):
            continue
        if entity_type == "INSERT":
            replace_insert(drawing, layout, entity, sources)
            continue
        if any("edge" not in source for source in sources):
            layout.delete_entity(entity)
            continue
        lightweight = entity_type == "LWPOLYLINE"
        if not lightweight and not entity.is_2d_polyline:
            raise ValueError("CANVAS_SOURCE_MISMATCH")
        count = len(entity)
        removed = {source["edge"] for source in sources}
        vertices = entity.get_points() if lightweight else None
        for run in remaining_polyline_runs(count, entity.is_closed, removed):
            remainder = entity.copy()
            if vertices is not None:
                remainder.set_points(vertices[index] for index in run)
            else:
                remainder.vertices[:] = [remainder.vertices[index] for index in run]
            remainder.close(False)
            layout.add_entity(remainder)
        layout.delete_entity(entity)


def remove_sources(drawing, replacements):
    if not replacements:
        return
    by_handle = group_sources(replacements)
    model = drawing.modelspace()
    tracked = {}
    for entity in model:
        handle = entity.dxf.handle
        if handle and handle.upper() in by_handle:
            tracked[handle.upper()] = entity
    apply_replacements(drawing, model, by_handle, tracked)


def add_paper_layout(drawing, overlay, settings):
    bounds = bbox.extents(overlay.modelspace())
    if not bounds.has_data:
        raise ValueError("CANVAS_PAPER_EMPTY")

    width, height = settings["size"]
    scale = settings["scale"]
    border, inset, footer = settings["margin"], settings["inset"], settings["footer"]
    inner_width, inner_height = width - 2 * border, height - 2 * border
    viewport_width = inner_width - 2 * inset
    viewport_height = inner_height - 2 * inset - footer
    model_scale = scale * settings["modelUnitsPerMm"]
    if bounds.size.x > viewport_width * model_scale or bounds.size.y > viewport_height * model_scale:
        raise ValueError("CANVAS_PAPER_TOO_SMALL")

    name = f"JYZ {settings['format']} 1-{scale}"
    layout_name = name
    suffix = 2
    while layout_name in drawing.layouts:
        layout_name = f"{name} ({suffix})"
        suffix += 1
    paper = drawing.layouts.new(layout_name)
    paper.page_setup(size=(width, height), margins=(border,) * 4, scale=(1, 1),
                     name=f"ISO_full_bleed_{settings['format']}")
    paper.set_plot_type(5)
    paper.print_lineweights(True)
    paper.plot_viewport_borders(False)
    paper.add_lwpolyline([(0, 0), (inner_width, 0), (inner_width, inner_height), (0, inner_height)], close=True)
    paper.add_line((0, footer), (inner_width, footer))
    paper.add_text(f"{settings['format']}   |   1:{scale}", dxfattribs={"insert": (inset, 2), "height": 3})
    viewport = paper.add_viewport(
        center=(inner_width / 2, footer + inset + viewport_height / 2),
        size=(viewport_width, viewport_height),
        view_center_point=(bounds.center.x, bounds.center.y),
        view_height=viewport_height * model_scale,
    )
    viewport.dxf.flags |= VSF_LOCK_ZOOM
    drawing.layouts.set_active_layout(layout_name)


original, overlay_path, destination, settings_path = sys.argv[1:]
settings = json.loads(Path(settings_path).read_text(encoding="utf-8"))
overlay = ezdxf.readfile(overlay_path)
for name, weight in settings["lineweights"].items():
    if name in overlay.layers:
        overlay.layers.get(name).dxf.lineweight = weight

if "JYZ-DIM" in overlay.dimstyles and "JYZ-DIM" in overlay.layers:
    line_type = overlay.layers.get("JYZ-DIM").dxf.linetype
    overlay.dimstyles.get("JYZ-DIM").set_linetypes(dimline=line_type, ext1=line_type, ext2=line_type)

for dimension in overlay.modelspace().query("DIMENSION"):
    dimension.override().render()

if original == "-":
    drawing = overlay
    drawing.header["$LWDISPLAY"] = True
else:
    drawing = ezdxf.readfile(original)
    remove_sources(drawing, settings["replacements"])
    loader = xref.Loader(overlay, drawing, conflict_policy=xref.ConflictPolicy.XREF_PREFIX)
    loader.load_modelspace()
    loader.execute()
if "paper" in settings:
    add_paper_layout(drawing, overlay, settings["paper"])
drawing.saveas(destination)
