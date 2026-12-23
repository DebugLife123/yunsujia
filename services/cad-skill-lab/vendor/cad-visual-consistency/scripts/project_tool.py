#!/usr/bin/env python3
"""Local record bookkeeping only; does not parse CAD or visually inspect images.

Python 3.10+, standard library. Exit 0: successful action/record-ready check;
1: invalid/malformed records or unsafe paths; 2: valid but blocked check.
"""
import argparse
import csv
import hashlib
import json
import math
import os
from pathlib import Path, PurePosixPath
import tempfile
import sys
from datetime import datetime, timezone
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from image_dimensions import ImageFormatError, read_dimensions

GATES = ('intake', 'capabilities', 'birdseye', 'rooms', 'panoramas', 'final')
CAPS = ('cad_read', 'image_view', 'image_generate', 'image_edit', 'panorama_view')
STATUSES = {'pending', 'pass', 'fail', 'unverifiable', 'needs_review', 'not_required'}
DIRS = ('inputs', 'references', 'outputs/birdseye', 'outputs/rooms',
        'outputs/panoramas', 'evidence', 'state', 'handoff')
CSV_FIELDS = ('id', 'kind', 'room', 'name_or_model', 'quantity', 'dimensions_mm',
              'placement', 'orientation', 'material_id', 'color_code', 'texture_direction',
              'file', 'source_ref', 'approval_status', 'approval_evidence', 'note')


def now():
    return datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')


def no_symlinks(path):
    for part in (path, *path.parents):
        if part.is_symlink() or (os.name=="nt" and part.exists() and
                                getattr(part.lstat(),"st_file_attributes",0) & 0x400):
            raise ValueError(f'Symlink is not allowed: {part.name}')


def root_path(value, require=True):
    path = Path(os.path.abspath(value))
    no_symlinks(path)
    if require and not path.is_dir():
        raise ValueError('Project directory does not exist')
    return path


def safe(root, value, file=False):
    if not isinstance(value, str) or not value or '\\' in value or ':' in value:
        raise ValueError(f'Invalid project-relative path: {value!r}')
    parts = PurePosixPath(value)
    if parts.is_absolute() or any(p in ('', '.', '..') for p in value.split('/')):
        raise ValueError(f'Unsafe project-relative path: {value!r}')
    if os.name=="nt":
        from pathlib import PureWindowsPath
        if any(PureWindowsPath(p).is_reserved() or p.endswith((" ",".")) or
               any(c in p for c in '<>"|?*') for p in parts.parts):
            raise ValueError("Invalid Windows filename")
    result = root.joinpath(*parts.parts)
    no_symlinks(result)
    if not result.resolve().is_relative_to(root.resolve()):
        raise ValueError('Path escapes project root')
    if file:
        if not result.is_file():
            raise ValueError(f'Missing file: {value}')
        with result.open('rb') as stream:
            stream.read(1)
    return result


def inspect_tree(root):
    for base, directories, files in os.walk(root, followlinks=False, onerror=lambda e: (_ for _ in ()).throw(e)):
        for name in directories + files:
            path = Path(base) / name
            no_symlinks(path)
            if not path.is_dir() and not path.is_file():
                raise ValueError(f'Not a regular file or directory: {path.relative_to(root)}')
    for name in DIRS:
        if not safe(root, name).is_dir():
            raise ValueError(f'Missing project directory: {name}')


def read_json(root, name):
    with safe(root, name, file=True).open(encoding='utf-8-sig') as stream:
        result = json.load(stream)
    if not isinstance(result, dict) or result.get('schema_version') != 1:
        raise ValueError(f'Expected schema_version 1 object: {name}')
    return result


def atomic_json(root, name, value):
    path = safe(root, name)
    temp = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent,
                                         prefix='.record-', suffix='.tmp', delete=False) as stream:
            temp = stream.name
            json.dump(value, stream, indent=2, ensure_ascii=False, allow_nan=False)
            stream.write('\n')
            stream.flush()
            os.fsync(stream.fileno())
        no_symlinks(path)
        os.replace(temp, path)
    finally:
        if temp and os.path.exists(temp):
            os.unlink(temp)


def resolution_mode(project):
    # Projects created before 1.5.5 used an implicit, fixed 4K agreement.
    mode = project.get("resolution_mode", "4k")
    if mode not in ("native", "4k"):
        raise ValueError("Unknown project resolution_mode")
    return mode


def format_policy(project):
    mode = resolution_mode(project)
    policy = {"resolution_mode":mode} if mode == "native" else {}
    overrides = project.get("output_formats", {})
    if not isinstance(overrides, dict):
        raise ValueError("output_formats must be an object")
    allowed = {"standard", "birdseye", "panorama"}
    for kind in ("room","panorama"):
        allowed.update(kind+":"+name for name in project["requested_outputs"][kind+"s"])
    formats = {}
    for view, spec in overrides.items():
        if view not in allowed or not isinstance(spec, dict) or not spec or set(spec) - {"ratio","pixels"}:
            raise ValueError("Invalid output format for " + str(view))
        for pair in spec.values():
            if not isinstance(pair,list) or len(pair)!=2 or not all(type(v) is int and v>0 for v in pair):
                raise ValueError("Expected a positive integer width and height: "+view)
        width,height = spec.get("ratio") or spec["pixels"]
        divisor = math.gcd(width,height)
        ratio = [width//divisor,height//divisor]
        pixels = spec.get("pixels")
        if pixels and pixels[0]*ratio[1] != pixels[1]*ratio[0]:
            raise ValueError("Aspect ratio conflicts with requested pixels: "+view)
        if view.partition(":")[0] == "panorama" and ratio != [2,1]:
            raise ValueError("A full panorama requires a 2:1 aspect ratio")
        if not pixels and mode == "4k" and ratio != ([2,1] if view.startswith("panorama") else [16,9]):
            raise ValueError("For custom framing with fixed 4K, specify the intended pixel dimensions")
        formats[view] = {"ratio":ratio, **({"pixels":pixels} if pixels else {})}
    if formats:
        policy["output_formats"] = formats
    return policy


def render_format(policy,view):
    panorama = view.partition(":")[0] == "panorama"
    formats = policy.get("output_formats",{})
    result = dict(formats.get(view, formats.get("panorama" if panorama else "standard", {})))
    if not result and not panorama and policy.get("resolution_mode")=="native":
        result["native_framing"] = True
    result.setdefault("ratio",[2,1] if panorama else [16,9])
    if policy.get("resolution_mode","4k") == "4k":
        result.setdefault("pixels",[4096,2048] if panorama else [3840,2160])
    return result


def size_issue(spec, kind, actual):
    w,h = actual
    if "pixels" in spec:
        expected = tuple(spec["pixels"])
        if actual != expected:
            return f"actual image dimensions {actual} do not match required {expected}"
    elif not spec.get("native_framing"):
        a,b = spec["ratio"]
        tolerance = 0 if kind == "panorama" else 2*b
        if abs(w*b - h*a) > tolerance:
            return f"expected a {a}:{b} composition, got {actual}"
    return None


def defaults(name):
    return {'schema_version': 1, 'project_id': str(uuid.uuid4()), 'name': name,
            'created_at': now(), 'mode': 'direct_ai', 'resolution_mode': 'native', 'cad_revision': None,
            'reference_revision': None,
            'capabilities': {c: {'status': 'unknown', 'evidence': [], 'detail': ''} for c in CAPS},
            'authorization': {'external_upload_approved': False, 'service': None,
                'approval_evidence': None},
            'gates': {g: {'status': 'pending', 'evidence': [], 'note': ''} for g in GATES},
            'requested_outputs': {'birdseye': 1, 'rooms': [], 'panoramas': []},
            'outputs': [], 'blockers': []}


def init_project(value, name, recognition=False):
    if not name.strip():
        raise ValueError('Project name must not be empty')
    root = root_path(value, require=False)
    if root.exists() and (not root.is_dir() or any(root.iterdir())):
        raise ValueError('Refusing existing initialized or nonempty project')
    root.mkdir(parents=True, exist_ok=True)
    for folder in DIRS:
        safe(root, folder).mkdir(parents=True, exist_ok=True)
    initial = defaults(name)
    if recognition:
        initial['recognition_required'] = True
        initial['structure_inventory'] = 1
        initial['provider_review_required'] = True
    atomic_json(root, 'state/project.json', initial)
    atomic_json(root, 'state/qa.json', {'schema_version': 1, 'checks': []})
    with safe(root, 'state/assets.csv').open('x', newline='', encoding='utf-8') as stream:
        csv.writer(stream).writerow(CSV_FIELDS)
    return {'created': str(root), 'record_consistency_only': True}


def digest_file(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def local_run_receipt(root, auth):
    name = 'evidence/local-run.json'
    if auth.get('approval_evidence') != name or digest_file(safe(root, name, file=True)) != auth.get('approval_sha256'):
        raise ValueError('Local run receipt changed')
    receipt = read_json(root, name)
    if not (receipt.get('generation') is True and receipt.get('executionProfile') == 'local_test_no_cost'
            and receipt.get('service') == auth.get('service') and receipt.get('model') == auth.get('model')):
        raise ValueError('Local run receipt does not match this channel')
    files = receipt.get('inputFiles')
    if not files or not all(f['relative'].startswith('inputs/') and
            digest_file(safe(root, f['relative'], file=True)) == f['sha256'] for f in files):
        raise ValueError('Uploaded drawings changed')


def current_manifest(root, project):
    files = []
    for directory in ('inputs', 'references'):
        for path in sorted(safe(root, directory).rglob('*')):
            no_symlinks(path)
            if path.is_file():
                files.append({'path': path.relative_to(root).as_posix(),
                              'size': path.stat().st_size, 'sha256': digest_file(path)})
    payload = {'files': sorted(files, key=lambda item: item['path']),
               'assets_register_sha256': digest_file(safe(root, 'state/assets.csv', file=True)),
               'cad_revision': project.get('cad_revision'),
               'reference_revision': project.get('reference_revision')}
    payload.update(format_policy(project))
    encoded = json.dumps(payload, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()
    return {'schema_version': 1, 'snapshot_id': 'sha256:' + hashlib.sha256(encoded).hexdigest(),
            'created_at': now(), **payload}


def snapshot(value):
    root = root_path(value)
    inspect_tree(root)
    project = read_json(root, 'state/project.json')
    if not isinstance(project.get('outputs'), list) or not isinstance(project.get('gates'), dict):
        raise ValueError('Invalid project outputs or gates')
    manifest = current_manifest(root, project)
    old_path = safe(root, 'state/input-manifest.json')
    old = read_json(root, 'state/input-manifest.json') if old_path.exists() else None
    if old and all(old.get(k) == manifest[k] for k in ('snapshot_id', 'files', 'cad_revision',
                                                     'reference_revision', 'assets_register_sha256')):
        return {'changed': False, 'snapshot_id': old['snapshot_id'], 'record_consistency_only': True}
    old_files = {f['path']: f for f in old['files']} if old else {}
    new_files = {f['path']: f for f in manifest['files']}
    log_path = safe(root, 'state/change-log.json')
    log = read_json(root, 'state/change-log.json') if log_path.exists() else {'schema_version': 1, 'changes': []}
    if not isinstance(log.get('changes'), list):
        raise ValueError('Invalid change-log changes')
    invalidated = []
    if old or project['outputs']:
        for output in project['outputs']:
            output['status'] = 'needs_review'
            invalidated.append(output.get('id'))
        for gate in ('intake', 'birdseye', 'rooms', 'panoramas', 'final'):
            project['gates'][gate] = {'status': 'needs_review', 'evidence': [],
                                     'note': 'Source snapshot changed; human re-review required.'}
        log['changes'].append({'timestamp': now(), 'previous_snapshot_id': old.get('snapshot_id') if old else None,
            'snapshot_id': manifest['snapshot_id'], 'added': sorted(new_files.keys() - old_files.keys()),
            'deleted': sorted(old_files.keys() - new_files.keys()),
            'modified': sorted(p for p in old_files.keys() & new_files.keys() if old_files[p] != new_files[p]),
            'assets_register_changed': not old or old.get('assets_register_sha256') != manifest['assets_register_sha256'],
            'invalidated_outputs': invalidated,
            'invalidation_reason': 'Conservative all-source dependency policy; additions, revisions, and unknown dependencies require review.',
            'dependencies': [{'output_id': o.get('id'), 'input_paths': o.get('input_paths', []),
                              'depends_on_outputs': o.get('depends_on_outputs', []),
                              'dependency_hashes': o.get('dependency_hashes', {})} for o in project['outputs']]})
        # Write invalidation before the new baseline; interruption can block, never silently approve.
        atomic_json(root, 'state/project.json', project)
    atomic_json(root, 'state/change-log.json', log)
    atomic_json(root, 'state/input-manifest.json', manifest)
    return {'changed': True, 'snapshot_id': manifest['snapshot_id'],
            'invalidated_outputs': invalidated, 'record_consistency_only': True}


def check(value):
    errors, blockers, warnings = [], [], []
    result = {'record_consistency_only': True, 'records_ready_for_human_review': False,
              'errors': errors, 'blockers': blockers, 'warnings': warnings}
    try:
        root = root_path(value)
        inspect_tree(root)
        p = read_json(root, 'state/project.json')
        qa = read_json(root, 'state/qa.json')
        def need(condition, message):
            if not condition:
                raise ValueError(message)
        def evidence(items, label, required=False):
            need(isinstance(items, list) and all(isinstance(x, str) for x in items), f'{label}: evidence must be a path list')
            if required and not items:
                blockers.append(f'{label}: no evidence recorded')
            for item in items:
                safe(root, item, file=True)
        with safe(root, 'state/assets.csv', file=True).open(encoding='utf-8-sig', newline='') as stream:
            registry = csv.DictReader(stream)
            need(registry.fieldnames == list(CSV_FIELDS), 'Invalid assets.csv header')
            for index, row in enumerate(registry, 2):
                need(None not in row and all(v is not None for v in row.values()), f'Invalid assets.csv row {index}')
                for field in ('file', 'source_ref'):
                    if row[field]:
                        need(row[field].startswith(('inputs/', 'references/')), f'Asset row {index}: {field} outside sources')
                        safe(root, row[field], file=True)
                if row['approval_evidence']:
                    safe(root, row['approval_evidence'], file=True)
                if row['approval_status'] == 'approved' and not row['approval_evidence']:
                    blockers.append(f'Asset row {index}: approved without evidence')
        need(p.get('mode') == 'direct_ai' and isinstance(p.get('name'), str), 'Invalid project mode/name')
        for key in ('cad_revision', 'reference_revision'):
            need(p.get(key) is None or isinstance(p[key], str), f'Invalid {key}')
        need(isinstance(p.get('blockers'), list) and all(isinstance(b, str) for b in p['blockers']), 'blockers must be a string list')
        blockers.extend(p['blockers'])
        requested = p['requested_outputs']
        need(type(requested['birdseye']) is int and requested['birdseye'] >= 1, 'At least one birdseye must be requested')
        for kind in ('rooms', 'panoramas'):
            values = requested[kind]
            need(isinstance(values, list) and all(isinstance(x, str) and x.strip() for x in values)
                 and len(values) == len(set(values)), f'Invalid requested {kind}')
        required_caps = {'cad_read', 'image_view', 'image_generate'}
        if requested['panoramas']:
            required_caps.add('panorama_view')
        for cap in CAPS:
            record = p['capabilities'][cap]
            need(record['status'] in ('unknown', 'verified', 'blocked'), f'Invalid capability {cap}')
            evidence(record['evidence'], f'Capability {cap}', record['status'] == 'verified')
            if cap in required_caps and record['status'] == 'blocked':
                blockers.append(f'Capability {cap}: {record["status"]}')
        for gate in GATES:
            record = p['gates'][gate]
            if gate == 'capabilities':  # Per-capability failures are checked above.
                continue
            need(record['status'] in STATUSES, f'Invalid gate {gate}')
            evidence(record['evidence'], f'Gate {gate}', record['status'] == 'pass')
            optional = gate in ('rooms', 'panoramas') and not requested[gate]
            if record['status'] != 'pass' and not (optional and record['status'] == 'not_required'):
                blockers.append(f'Gate {gate}: {record["status"]}')
        auth = p['authorization']
        need(type(auth['external_upload_approved']) is bool, 'Invalid upload approval flag')
        if auth.get('execution_profile') == 'local_test_no_cost':
            need(auth['external_upload_approved'] and auth.get('service') and auth.get('model'),
                 'Local run service configuration missing')
            local_run_receipt(root, auth)
        elif any(k in auth for k in ('max_paid_calls','paid_calls_used','max_paid_cost','paid_cost_used','currency','call_cost_ceiling')):
            auth = {'max_paid_calls':0, 'paid_calls_used':0, 'paid_cost_used':0,
                    'max_paid_cost':None, 'currency':None, **auth}
            for key in ('max_paid_calls', 'paid_calls_used'):
                need(type(auth[key]) is int and auth[key] >= 0, f'Invalid {key}')
            for key in ('max_paid_cost', 'paid_cost_used'):
                v = auth[key]
                need((key == 'max_paid_cost' and v is None) or
                     (type(v) in (int, float) and math.isfinite(v) and v >= 0), f'Invalid {key}')
            if auth['approval_evidence'] is not None:
                safe(root, auth['approval_evidence'], file=True)
            if auth['paid_calls_used'] > auth['max_paid_calls']:
                blockers.append('Paid call budget exceeded')
            if auth['max_paid_cost'] is not None and auth['paid_cost_used'] > auth['max_paid_cost']:
                blockers.append('Paid cost budget exceeded')
            if auth['paid_calls_used'] or auth['paid_cost_used']:
                if not auth['external_upload_approved'] or not auth['approval_evidence'] or not auth['service']:
                    blockers.append('Recorded service usage lacks upload/service authorization evidence')
                if auth['max_paid_cost'] is None or not auth['currency']:
                    blockers.append('Recorded paid usage lacks a cost ceiling/currency')
        manifest = None
        current = current_manifest(root, p)
        if safe(root, 'state/input-manifest.json').exists():
            manifest = read_json(root, 'state/input-manifest.json')
            need(isinstance(manifest.get('files'), list), 'Invalid manifest file list')
            for item in manifest['files']:
                path = item['path']
                need(path.startswith(('inputs/', 'references/')), 'Manifest file outside source directories')
                safe(root, path)
            if current['snapshot_id'] != manifest.get('snapshot_id') or current['files'] != manifest['files']:
                blockers.append('Source snapshot is stale; run snapshot and re-review')
        else:
            blockers.append('No source snapshot recorded')
        result['snapshot_id'] = manifest.get('snapshot_id') if manifest else None
        if not current['files']:
            blockers.append('No source files recorded')
        outputs = p['outputs']
        need(isinstance(outputs, list), 'outputs must be a list')
        ids = [o['id'] for o in outputs]
        need(all(isinstance(i, str) and i for i in ids) and len(ids) == len(set(ids)), 'Output IDs must be unique strings')
        by_id = dict(zip(ids, outputs))
        actual_hashes = {}
        for output in outputs:
            label = f'Output {output["id"]}'
            need(output['kind'] in ('birdseye', 'room', 'panorama'), f'{label}: invalid kind')
            need(output['status'] in STATUSES - {'not_required'}, f'{label}: invalid status')
            need(output['file'].startswith('outputs/'), f'{label}: file must be under outputs/')
            path = safe(root, output['file'], file=True)
            try:
                actual = read_dimensions(path)
                result.setdefault('image_dimensions_read', {})[output['id']] = list(actual)
                view = output['kind'] if output['kind']=='birdseye' else output['kind']+':'+str(output.get('target',''))
                issue = size_issue(render_format(format_policy(p),view), output['kind'], actual)
                if issue:
                    blockers.append(f'{label}: {issue}')
            except ImageFormatError as exc:
                blockers.append(f'{label}: image dimensions unavailable: {exc}')
            evidence(output['evidence'], label, output['status'] == 'pass')
            if output['status'] != 'pass':
                blockers.append(f'{label}: {output["status"]}')
            actual_hashes[output['id']] = digest_file(path)
            if not output.get('sha256') or output['sha256'] != actual_hashes[output['id']]:
                blockers.append(f'{label}: missing or changed file hash')
            based = output['based_on']
            if not manifest or based.get('snapshot_id') != manifest['snapshot_id']:
                blockers.append(f'{label}: stale/missing source snapshot dependency')
            for key in ('cad_revision', 'reference_revision'):
                if key not in based or based[key] != p.get(key):
                    blockers.append(f'{label}: stale/missing {key}')
            inputs = output.get('input_paths', [])
            need(isinstance(inputs, list), f'{label}: invalid input_paths')
            if not inputs:
                blockers.append(f'{label}: source dependencies missing')
            for item in inputs:
                need(isinstance(item, str) and item.startswith(('inputs/', 'references/')), f'{label}: invalid source dependency')
                safe(root, item, file=True)
            deps = output.get('depends_on_outputs', [])
            need(isinstance(deps, list) and all(isinstance(d, str) for d in deps), f'{label}: invalid output dependencies')
            dependency_hashes = output.get('dependency_hashes', {})
            need(isinstance(dependency_hashes, dict), f'{label}: dependency_hashes must be an object')
            for dep in deps:
                if dep not in by_id or by_id[dep]['status'] != 'pass':
                    blockers.append(f'{label}: missing/unreviewed dependency {dep}')
                if dep in by_id:
                    locked_hash = dependency_hashes.get(dep)
                    actual_dep_hash = digest_file(safe(root, by_id[dep]['file'], file=True))
                    if not locked_hash or locked_hash != by_id[dep].get('sha256') or locked_hash != actual_dep_hash:
                        blockers.append(f'{label}: missing/stale dependency hash for {dep}; explicit downstream re-review required')
            if output['kind'] != 'birdseye':
                bird = based.get('birdseye_id')
                if bird not in by_id or by_id[bird]['kind'] != 'birdseye' or bird not in deps:
                    blockers.append(f'{label}: missing birdseye dependency')
        if len(set(actual_hashes.values())) != len(actual_hashes):
            blockers.append('Multiple output IDs share the same image bytes; review room-to-file mapping')
        def visit(node, ancestors):
            if node in ancestors:
                raise ValueError('Cyclic output dependencies')
            for dep in by_id[node].get('depends_on_outputs', []):
                if dep in by_id:
                    visit(dep, ancestors | {node})
        for node in by_id:
            visit(node, set())
        if sum(o['kind'] == 'birdseye' and o['status'] == 'pass' for o in outputs) < requested['birdseye']:
            blockers.append('Requested birdseye artifacts missing or unreviewed')
        for kind, plural in (('room', 'rooms'), ('panorama', 'panoramas')):
            for target in requested[plural]:
                if not any(o['kind'] == kind and o.get('target') == target and o['status'] == 'pass' for o in outputs):
                    blockers.append(f'Requested {kind} artifact missing or unreviewed: {target}')
        need(isinstance(qa.get('checks'), list), 'QA checks must be a list')
        qa_ids = [entry['id'] for entry in qa['checks']]
        need(all(isinstance(i, str) and i for i in qa_ids) and len(qa_ids) == len(set(qa_ids)), 'QA IDs must be unique strings')
        qa_by_id = dict(zip(qa_ids, qa['checks']))
        coverage = {image_id: set() for image_id in by_id}
        if not qa['checks']:
            blockers.append('No QA checks recorded')
        for entry in qa['checks']:
            label = f'QA {entry["id"]}'
            need(entry['severity'] in ('critical', 'general') and entry['result'] in ('pass', 'fail', 'unverifiable')
                 and entry['repair_status'] in ('open', 'needs_recheck', 'closed'), f'{label}: invalid status')
            need(entry['dimension'] in ('structure', 'style', 'pixel', 'panorama'), f'{label}: invalid dimension')
            need(isinstance(entry['output_sha256'], str) and isinstance(entry['snapshot_id'], str),
                 f'{label}: output_sha256 and snapshot_id must be strings')
            for key in ('stage', 'image_id', 'source_ref', 'object_id', 'location', 'reviewer', 'date', 'note'):
                need(isinstance(entry[key], str), f'{label}: missing/invalid {key}')
            evidence(entry['before_evidence'], label + ' before', True)
            evidence(entry['after_evidence'], label + ' after', entry['repair_status'] == 'closed' and entry['result'] != 'pass')
            if entry['image_id'] not in by_id:
                blockers.append(f'{label}: image_id not found')
            safe(root, entry['source_ref'], file=True)
            closed = entry['result'] == 'pass' and entry['repair_status'] == 'closed'
            current_evidence = (entry['image_id'] in by_id
                                and entry['output_sha256'] == actual_hashes[entry['image_id']]
                                and entry['snapshot_id'] == current['snapshot_id'])
            if closed and current_evidence:
                coverage[entry['image_id']].add(entry['dimension'])
            if entry['result'] != 'pass' and entry['repair_status'] == 'closed':
                recheck = qa_by_id.get(entry.get('recheck_id'), {})
                closed = (recheck.get('result') == 'pass' and recheck.get('repair_status') == 'closed'
                          and recheck.get('image_id') == entry['image_id']
                          and recheck.get('object_id') == entry['object_id']
                          and recheck.get('dimension') == entry['dimension']
                          and recheck.get('output_sha256') == actual_hashes.get(entry['image_id'])
                          and recheck.get('snapshot_id') == current['snapshot_id'])
            if entry['severity'] == 'critical' and not closed:
                blockers.append(f'{label}: unresolved critical check (closed fail/unverifiable requires a linked passing recheck)')
        for output in outputs:
            required_dimensions = {'structure', 'style', 'pixel'}
            if output['kind'] == 'panorama':
                required_dimensions.add('panorama')
            missing = required_dimensions - coverage[output['id']]
            if missing:
                blockers.append(f'Output {output["id"]}: missing current pass/closed QA coverage: {", ".join(sorted(missing))}')
        from recognition_guard import check_recognition
        rec_blockers, rec_warnings = check_recognition(root, p, current['snapshot_id'], safe, digest_file)
        blockers.extend(rec_blockers)
        warnings.extend(rec_warnings)
        warnings.append('Record hashes, file dimensions and basic PNG/JPEG framing only; no full pixel decoding. Evidence contents, CAD geometry, image fidelity, and approval meaning were not verified.')
    except (ValueError, TypeError, KeyError, OSError, AttributeError, RecursionError) as exc:
        errors.append(str(exc))
    result['records_ready_for_human_review'] = not errors and not blockers
    return result


def handoff(value):
    root = root_path(value)
    inspect_tree(root)
    report = check(value)
    p = read_json(root, 'state/project.json')
    qa = read_json(root, 'state/qa.json')
    counts = {status: sum(q.get('result') == status for q in qa.get('checks', [])) for status in ('pass', 'fail', 'unverifiable')}
    text = '# CAD visual consistency: recorded handoff\n\n'
    text += 'No CAD parsing or visual geometry validation was performed by this helper.\n'
    text += 'This is local record consistency only, not a quality certificate or permission to upload.\n\n'
    text += f'Project: {p.get("name")}\n\nGenerated: {now()}\n\n'
    text += f'Last manifest: `{report.get("snapshot_id")}` (`state/input-manifest.json`)\n\n'
    text += '## Gates\n' + ''.join(f'- {g}: {p.get("gates", {}).get(g, {}).get("status", "missing")}\n' for g in GATES)
    text += '\n## Outputs\n' + (''.join(f'- {o.get("id")}: `{o.get("file")}` — {o.get("status")}\n' for o in p.get('outputs', [])) or '- None recorded\n')
    text += '\n## QA counts\n' + json.dumps(counts) + '\n\n## Authorization record\n```json\n'
    text += json.dumps(p.get('authorization'), indent=2, ensure_ascii=False) + '\n```\n\n## Record check\n```json\n'
    text += json.dumps(report, indent=2, ensure_ascii=False) + '\n```\n'
    name = 'handoff/handoff-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ') + '-' + uuid.uuid4().hex[:8] + '.md'
    with safe(root, name).open('x', encoding='utf-8') as stream:
        stream.write(text)
    return {'handoff': name, 'record_consistency_only': True,
            'records_ready_for_human_review': report['records_ready_for_human_review']}


def recognition_check(value, stage=None):
    result = {'record_consistency_only': True, 'errors': [], 'blockers': [], 'warnings': []}
    try:
        from recognition_guard import check_recognition
        root = root_path(value)
        inspect_tree(root)
        project = read_json(root, 'state/project.json')
        if project.get('recognition_required') is not True:
            result['blockers'].append('Recognition guard must be explicitly enabled for this entry point')
        else:
            snapshot_id = current_manifest(root, project)['snapshot_id']
            blockers, warnings = check_recognition(root, project, snapshot_id, safe, digest_file, stage)
            result['blockers'].extend(blockers)
            result['warnings'].extend(warnings)
    except (ValueError, TypeError, KeyError, OSError, AttributeError) as exc:
        result['errors'].append(str(exc))
    result['recognition_records_current'] = not result['errors'] and not result['blockers']
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    for command in ('init', 'snapshot', 'check', 'handoff', 'recognition-check', 'designer-defaults', 'account-defaults', 'provider-questions'):
        sub = commands.add_parser(command)
        sub.add_argument('project')
        if command == 'provider-questions':
            sub.add_argument('--cards', action='store_true', help='Group located questions and suppress answered ones awaiting review')
            sub.add_argument('--role', choices=['customer','designer'], default='customer')
        if command in ('designer-defaults','account-defaults'):
            sub.add_argument('--owner', required=True)
        if command == 'init':
            sub.add_argument('--name', required=True)
            sub.add_argument('--recognition', action='store_true', help='Require version-bound recognition confirmation')
        if command in ('provider-questions', 'recognition-check'):
            sub.add_argument('--stage', help='birdseye, room:<name> or panorama:<name>')
    prod = commands.add_parser('production')
    prod.add_argument('project')
    prod.add_argument('action', choices=['audit-template','audit','shortlist','choose-repair','style-review','frame-template','reject-view','scope','brief','reconcile','begin','review','preview','approve-bird','flag-bird','pack','release-check'])
    prod.add_argument('--request', help='Project-relative JSON request')
    args = parser.parse_args(argv)
    try:
        if args.command == 'production':
            from production import execute
            result = execute(root_path(args.project), args.action, args.request)
        elif args.command == 'provider-questions':
            from provider_review import cards, review_state, stage_issues
            root = root_path(args.project)
            data = read_json(root, 'state/recognition-confirmation.json')
            basis = data['basis']
            prediction = json.loads(safe(root,basis['prediction']['path'],file=True).read_text(encoding="utf-8-sig"))
            answers = json.loads(safe(root,basis['answers']['path'],file=True).read_text(encoding="utf-8-sig"))
            source = digest_file(safe(root,prediction['source_path'],file=True))
            project = read_json(root, 'state/project.json')
            for key in ('prediction', 'answers'):
                record = basis[key]
                if (not record['path'].startswith('references/recognition/') or
                        digest_file(safe(root, record['path'], file=True)) != record['sha256']):
                    raise ValueError("Stale " + key + " reference")
            if (basis['project_id'] != project['project_id'] or source != prediction['source_sha256']
                    or not prediction['source_path'].startswith('inputs/')
                    or basis['snapshot_id'] != current_manifest(root, project)['snapshot_id']):
                raise ValueError("Refresh the recognition basis for the current project and drawing")
            issues, deferred = stage_issues(data['issues'], project, args.stage)
            pending, awaiting = review_state(data['issues'], answers, source, basis['run_id'],
                                             args.role, project['project_id'], active=issues)
            result = cards(data['issues'], pending, args.role) if args.cards else {"questions":pending}
            if args.stage:
                result['deferred'] = deferred
            if args.cards:
                result['basis'] = {'project_id':project['project_id'], 'run_id':basis['run_id'],
                                   'source_sha256':source, 'source_path':prediction['source_path']}
            result['awaiting_review'] = awaiting
        elif args.command in ('designer-defaults','account-defaults'):
            from designer_defaults import build_defaults
            root = root_path(args.project)
            project = read_json(root, 'state/project.json')
            brief = read_json(root, 'state/design-brief.json')
            profile = read_json(root, 'state/designer-defaults.json') if safe(root, 'state/designer-defaults.json').exists() else None
            result = build_defaults(args.owner, project['project_id'], profile, brief)
        elif args.command == 'init':
            result = init_project(args.project, args.name, recognition=args.recognition)
        elif args.command == 'recognition-check':
            result = recognition_check(args.project, args.stage)
        else:
            result = globals()[args.command](args.project)
        code = 1 if result.get('errors') else (2 if args.command in ('check', 'recognition-check', 'production') and result.get('blockers') else 0)
    except (ValueError, TypeError, KeyError, OSError, AttributeError) as exc:
        result, code = {'record_consistency_only': True, 'errors': [str(exc)]}, 1
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return code


if __name__ == '__main__':
    raise SystemExit(main())
