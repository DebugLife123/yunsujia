"""Hermetic synthetic fixtures: no CAD parsing, image generation, or visual QA."""
import contextlib
import csv
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import struct
import zlib
from functools import lru_cache
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts/project_tool.py'
spec = importlib.util.spec_from_file_location('project_tool', SCRIPT)
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)


@lru_cache(maxsize=8)
def png(width=3840, height=2160, gray=0):
    def chunk(kind, body):
        return struct.pack('>I', len(body)) + kind + body + struct.pack('>I', zlib.crc32(kind + body) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 0, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress((b'\0' + bytes([gray])*width) * height)) + chunk(b'IEND', b''))


class ProjectToolTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / 'project'
        tool.init_project(self.root, 'Synthetic project')

    def write(self, relative, data='synthetic data'):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(data, bytes):
            path.write_bytes(data)
        else:
            path.write_text(data, encoding='utf-8')
        return path

    def project(self):
        return tool.read_json(self.root, 'state/project.json')

    def save(self, value):
        tool.atomic_json(self.root, 'state/project.json', value)

    def ready(self):
        self.write('inputs/drawing.txt')
        self.write('references/style.txt')
        self.write('evidence/review.txt', 'Synthetic record only, no actual visual evidence.')
        artifact = self.write('outputs/birdseye/bird.txt', png())
        manifest = tool.snapshot(self.root)
        p = self.project()
        for cap in p['capabilities'].values():
            cap.update(status='verified', evidence=['evidence/review.txt'])
        for gate in p['gates'].values():
            gate.update(status='pass', evidence=['evidence/review.txt'])
        for gate in ('rooms', 'panoramas'):
            p['gates'][gate].update(status='not_required', evidence=[])
        p['outputs'] = [{'id': 'bird-1', 'kind': 'birdseye', 'target': None,
            'based_on': {'snapshot_id': manifest['snapshot_id'], 'cad_revision': None, 'reference_revision': None},
            'file': 'outputs/birdseye/bird.txt', 'sha256': tool.digest_file(artifact), 'status': 'pass',
            'evidence': ['evidence/review.txt'], 'input_paths': ['inputs/drawing.txt', 'references/style.txt'],
            'depends_on_outputs': [], 'dependency_hashes': {}}]
        self.save(p)
        qa_base = {
            'id': 'qa-1', 'stage': 'birdseye', 'image_id': 'bird-1', 'source_ref': 'inputs/drawing.txt',
            'object_id': 'wall-1', 'location': 'north', 'severity': 'critical', 'result': 'pass',
            'repair_status': 'closed', 'before_evidence': ['evidence/review.txt'],
            'after_evidence': [], 'reviewer': 'Synthetic reviewer', 'date': '2000-01-01', 'note': '',
            'output_sha256': tool.digest_file(artifact), 'snapshot_id': manifest['snapshot_id']}
        checks = [dict(qa_base, id=('qa-1' if d == 'structure' else 'qa-' + d), dimension=d)
                  for d in ('structure', 'style', 'pixel')]
        tool.atomic_json(self.root, 'state/qa.json', {'schema_version': 1, 'checks': checks})
        return p

    def add_output_qa(self, output_id):
        output = next(o for o in self.project()['outputs'] if o['id'] == output_id)
        qa = tool.read_json(self.root, 'state/qa.json')
        dimensions = ['structure', 'style', 'pixel'] + (['panorama'] if output['kind'] == 'panorama' else [])
        for dimension in dimensions:
            qa['checks'].append(dict(qa['checks'][0], id=output_id + '-' + dimension,
                image_id=output_id, dimension=dimension, output_sha256=tool.digest_file(self.root / output['file']),
                snapshot_id=tool.current_manifest(self.root, self.project())['snapshot_id']))
        tool.atomic_json(self.root, 'state/qa.json', qa)

    def test_init_defaults_no_pass_and_refuses_overwrite(self):
        self.assertTrue((self.root / 'outputs/panoramas').is_dir())
        p = self.project()
        self.assertTrue(all(g['status'] == 'pending' for g in p['gates'].values()))
        before = (self.root / 'state/project.json').read_bytes()
        with self.assertRaises(ValueError):
            tool.init_project(self.root, 'Overwrite')
        self.assertEqual(before, (self.root / 'state/project.json').read_bytes())
        other = Path(self.temp.name) / 'other'
        other.mkdir()
        (other / 'keep.txt').write_text('keep')
        with self.assertRaises(ValueError):
            tool.init_project(other, 'Overwrite')
        self.assertEqual('keep', (other / 'keep.txt').read_text())

    def test_snapshot_hashes_all_files_sorted_nonmutating(self):
        a = self.write('inputs/a.bin', 'A')
        b = self.write('references/nested/b.bin', 'B')
        original = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in (a, b)}
        tool.snapshot(self.root)
        data = tool.read_json(self.root, 'state/input-manifest.json')
        self.assertEqual([f['path'] for f in data['files']], ['inputs/a.bin', 'references/nested/b.bin'])
        self.assertEqual(data['files'][0]['sha256'], hashlib.sha256(b'A').hexdigest())
        self.assertEqual(data['files'][0]['size'], 1)
        self.assertEqual(original, {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in (a, b)})

    def test_unchanged_snapshot_does_not_reset_status(self):
        self.ready()
        project_before = (self.root / 'state/project.json').read_bytes()
        manifest_before = (self.root / 'state/input-manifest.json').read_bytes()
        self.assertFalse(tool.snapshot(self.root)['changed'])
        self.assertEqual(project_before, (self.root / 'state/project.json').read_bytes())
        self.assertEqual(manifest_before, (self.root / 'state/input-manifest.json').read_bytes())
        self.assertTrue(tool.check(self.root)['records_ready_for_human_review'])

    def test_each_source_change_invalidates_and_logs(self):
        for operation in ('add', 'modify', 'delete', 'rename', 'revision'):
            with self.subTest(operation=operation):
                self.ready()
                if operation == 'add':
                    self.write('references/added.txt')
                elif operation == 'modify':
                    self.write('inputs/drawing.txt', 'changed')
                elif operation == 'delete':
                    (self.root / 'references/style.txt').unlink()
                elif operation == 'rename':
                    (self.root / 'references/style.txt').rename(self.root / 'references/renamed.txt')
                else:
                    p = self.project()
                    p['cad_revision'] = 'revision-2'
                    self.save(p)
                self.assertTrue(tool.snapshot(self.root)['changed'])
                p = self.project()
                self.assertEqual(p['outputs'][0]['status'], 'needs_review')
                for gate in ('birdseye', 'rooms', 'panoramas', 'final'):
                    self.assertEqual(p['gates'][gate]['status'], 'needs_review')
                log = tool.read_json(self.root, 'state/change-log.json')['changes'][-1]
                self.assertEqual(log['invalidated_outputs'], ['bird-1'])
                self.assertIn('dependencies', log)
                if operation == 'rename':
                    self.assertIn('references/style.txt', log['deleted'])
                    self.assertIn('references/renamed.txt', log['added'])

    def test_snapshot_invalidates_missing_dependencies(self):
        p = self.ready()
        del p['outputs'][0]['input_paths']
        del p['outputs'][0]['depends_on_outputs']
        self.save(p)
        self.write('references/style.txt', 'changed')
        tool.snapshot(self.root)
        self.assertEqual(self.project()['outputs'][0]['status'], 'needs_review')

    def test_asset_register_update_invalidates_baseline(self):
        self.ready()
        with (self.root / 'state/assets.csv').open('a') as stream:
            stream.write('chair-1,furniture,Living,Chair,,,,,,,,references/style.txt,inputs/drawing.txt,pending,,\n')
        self.assertFalse(tool.check(self.root)['records_ready_for_human_review'])
        tool.snapshot(self.root)
        self.assertEqual(self.project()['outputs'][0]['status'], 'needs_review')
        log = tool.read_json(self.root, 'state/change-log.json')['changes'][-1]
        self.assertTrue(log['assets_register_changed'])

    def test_asset_registry_unsafe_paths_and_unproven_approval_block(self):
        self.ready()
        row = dict.fromkeys(tool.CSV_FIELDS, '')
        row.update(id='material-1', kind='material', file='references/style.txt', approval_status='approved')
        def write_row():
            with (self.root / 'state/assets.csv').open('w', newline='') as stream:
                writer = csv.DictWriter(stream, fieldnames=tool.CSV_FIELDS)
                writer.writeheader()
                writer.writerow(row)
        write_row()
        self.assertTrue(any('approved without evidence' in b for b in tool.check(self.root)['blockers']))
        row.update(approval_evidence='../outside.txt')
        write_row()
        self.assertTrue(tool.check(self.root)['errors'])

    def test_stale_snapshot_is_blocked_without_mutation(self):
        self.ready()
        self.write('inputs/drawing.txt', 'Changed without snapshot')
        before = (self.root / 'state/project.json').read_bytes()
        report = tool.check(self.root)
        self.assertFalse(report['records_ready_for_human_review'])
        self.assertTrue(any('stale' in b for b in report['blockers']))
        self.assertEqual(before, (self.root / 'state/project.json').read_bytes())

    def test_symlink_sources_and_managed_directories_rejected(self):
        outside = Path(self.temp.name) / 'outside.txt'
        outside.write_text('outside')
        link = self.root / 'inputs/link.txt'
        link.symlink_to(outside)
        with self.assertRaises(ValueError):
            tool.snapshot(self.root)
        self.assertTrue(tool.check(self.root)['errors'])
        link.unlink()
        for directory in ('evidence', 'handoff'):
            (self.root / directory).rmdir()
            (self.root / directory).symlink_to(Path(self.temp.name), target_is_directory=True)
            with self.assertRaises(ValueError):
                tool.snapshot(self.root)
            (self.root / directory).unlink()
            (self.root / directory).mkdir()
        state = self.root / 'state'
        state.rename(self.root / 'state-real')
        state.symlink_to(self.root / 'state-real', target_is_directory=True)
        with self.assertRaises(ValueError):
            tool.snapshot(self.root)

    def test_project_symlink_rejected(self):
        alias = Path(self.temp.name) / 'alias'
        alias.symlink_to(self.root, target_is_directory=True)
        with self.assertRaises(ValueError):
            tool.init_project(alias, 'Alias')
        self.assertTrue(tool.check(alias)['errors'])

    def test_traversal_absolute_backslash_and_evidence_symlink_rejected(self):
        for path in ('../outside.txt', '/tmp/outside.txt', 'evidence/../escape', 'C:\\outside', 'evidence//review.txt'):
            with self.subTest(path=path):
                p = self.ready()
                p['gates']['final']['evidence'] = [path]
                self.save(p)
                self.assertTrue(tool.check(self.root)['errors'])
        p = self.ready()
        outside = Path(self.temp.name) / 'outside.txt'
        outside.write_text('outside')
        (self.root / 'evidence/review.txt').unlink()
        (self.root / 'evidence/review.txt').symlink_to(outside)
        self.assertTrue(tool.check(self.root)['errors'])

    def test_fresh_project_is_blocked_not_structurally_invalid(self):
        report = tool.check(self.root)
        self.assertEqual(report['errors'], [])
        self.assertTrue(report['blockers'])
        self.assertFalse(report['records_ready_for_human_review'])
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(tool.main(['check', str(self.root)]), 2)

    def test_only_record_readiness_not_geometry_validation(self):
        self.ready()
        report = tool.check(self.root)
        self.assertEqual(report['errors'], [])
        self.assertEqual(report['blockers'], [])
        self.assertTrue(report['records_ready_for_human_review'])
        self.assertTrue(report['record_consistency_only'])
        self.assertNotIn('geometry_verified', report)

    def test_missing_or_empty_evidence_blocks(self):
        p = self.ready()
        p['gates']['final']['evidence'] = []
        self.save(p)
        self.assertFalse(tool.check(self.root)['records_ready_for_human_review'])
        p['gates']['final']['evidence'] = ['evidence/missing.txt']
        self.save(p)
        self.assertTrue(tool.check(self.root)['errors'])

    def test_open_critical_fail_and_unverifiable_block(self):
        self.ready()
        for status in ('fail', 'unverifiable'):
            for repair in ('open', 'needs_recheck', 'closed'):
                with self.subTest(status=status, repair=repair):
                    qa = tool.read_json(self.root, 'state/qa.json')
                    qa['checks'][0].update(result=status, repair_status=repair, after_evidence=['evidence/review.txt'])
                    tool.atomic_json(self.root, 'state/qa.json', qa)
                    self.assertTrue(any('critical' in b for b in tool.check(self.root)['blockers']))

    def test_malformed_json_is_error(self):
        self.write('state/project.json', '{broken')
        report = tool.check(self.root)
        self.assertTrue(report['errors'])
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(tool.main(['check', str(self.root)]), 1)

    def test_historical_critical_failure_requires_linked_passing_recheck(self):
        self.ready()
        qa = tool.read_json(self.root, 'state/qa.json')
        original = qa['checks'][0]
        recheck = dict(original, id='qa-2')
        original.update(result='fail', repair_status='closed', after_evidence=['evidence/review.txt'], recheck_id='qa-2')
        qa['checks'].append(recheck)
        tool.atomic_json(self.root, 'state/qa.json', qa)
        self.assertTrue(tool.check(self.root)['records_ready_for_human_review'])
        recheck['object_id'] = 'different-object'
        tool.atomic_json(self.root, 'state/qa.json', qa)
        self.assertFalse(tool.check(self.root)['records_ready_for_human_review'])

    def test_budget_bounds_and_approval(self):
        for changes in ({'paid_calls_used': 1}, {'paid_cost_used': 1, 'max_paid_cost': 0},
                        {'paid_calls_used': 1, 'max_paid_calls': 2, 'max_paid_cost': 5, 'currency': 'USD'}):
            p = self.ready()
            p['authorization'].update(changes)
            self.save(p)
            self.assertFalse(tool.check(self.root)['records_ready_for_human_review'])
        for key, value in (('paid_calls_used', -1), ('max_paid_cost', -1), ('paid_calls_used', 0.5),
                           ('max_paid_calls', True), ('paid_cost_used', float('nan'))):
            p = self.ready()
            p['authorization'][key] = value
            (self.root / 'state/project.json').write_text(json.dumps(p))
            self.assertTrue(tool.check(self.root)['errors'])

    def test_artifact_overwrite_and_missing_hash_block(self):
        p = self.ready()
        self.write('outputs/birdseye/bird.txt', 'overwritten')
        self.assertTrue(any('hash' in b for b in tool.check(self.root)['blockers']))
        p = self.ready()
        del p['outputs'][0]['sha256']
        self.save(p)
        self.assertTrue(any('hash' in b for b in tool.check(self.root)['blockers']))

    def test_requested_room_and_panorama_must_exist(self):
        p = self.ready()
        p['requested_outputs'].update(rooms=['Living'], panoramas=['Living-360'])
        self.save(p)
        report = tool.check(self.root)
        self.assertTrue(any('Requested room' in b for b in report['blockers']))
        self.assertTrue(any('Requested panorama' in b for b in report['blockers']))

    def test_room_requires_birdseye_dependency_and_current_file(self):
        p = self.ready()
        room_file = self.write('outputs/rooms/living.txt', png(gray=8))
        room = dict(p['outputs'][0], id='room-1', kind='room', target='Living', file='outputs/rooms/living.txt', sha256=tool.digest_file(room_file))
        p['outputs'].append(room)
        self.save(p)
        self.assertTrue(any('birdseye dependency' in b for b in tool.check(self.root)['blockers']))
        room['based_on'] = dict(room['based_on'], birdseye_id='bird-1')
        room['depends_on_outputs'] = ['bird-1']
        room['dependency_hashes'] = {'bird-1': p['outputs'][0]['sha256']}
        self.save(p)
        self.assertFalse(tool.check(self.root)['records_ready_for_human_review'])
        self.add_output_qa('room-1')
        self.assertTrue(tool.check(self.root)['records_ready_for_human_review'])
        self.write('outputs/birdseye/bird.txt', 'changed upstream')
        self.assertFalse(tool.check(self.root)['records_ready_for_human_review'])

    def test_dependency_cycle_rejected(self):
        p = self.ready()
        p['outputs'][0]['depends_on_outputs'] = ['bird-1']
        self.save(p)
        self.assertTrue(tool.check(self.root)['errors'])

    def test_reapproved_changed_birdseye_still_invalidates_old_room_dependency(self):
        p = self.ready()
        room_file = self.write('outputs/rooms/linked.png', png(gray=9))
        room = dict(p['outputs'][0], id='room-linked', kind='room', target='Living',
                    file='outputs/rooms/linked.png', sha256=tool.digest_file(room_file),
                    depends_on_outputs=['bird-1'], dependency_hashes={'bird-1': p['outputs'][0]['sha256']})
        room['based_on'] = dict(room['based_on'], birdseye_id='bird-1')
        p['outputs'].append(room)
        self.save(p)
        self.add_output_qa('room-linked')
        self.assertTrue(tool.check(self.root)['records_ready_for_human_review'])
        # Change actual PNG bytes, then explicitly update only the upstream record and QA.
        kind, body = b'tEXt', b'Comment\0Updated synthetic upstream'
        chunk = struct.pack('>I', len(body)) + kind + body + struct.pack('>I', zlib.crc32(kind + body) & 0xffffffff)
        bird_file = self.write('outputs/birdseye/bird.txt', png()[:-12] + chunk + png()[-12:])
        p['outputs'][0]['sha256'] = tool.digest_file(bird_file)
        self.save(p)
        qa = tool.read_json(self.root, 'state/qa.json')
        for q in qa['checks']:
            if q['image_id'] == 'bird-1':
                q['output_sha256'] = p['outputs'][0]['sha256']
        tool.atomic_json(self.root, 'state/qa.json', qa)
        report = tool.check(self.root)
        self.assertEqual(report['errors'], [])
        self.assertFalse(report['records_ready_for_human_review'])
        self.assertTrue(any('stale dependency hash for bird-1' in b for b in report['blockers']))
        # The checker never silently rebases the downstream output.
        self.assertNotEqual(self.project()['outputs'][1]['dependency_hashes']['bird-1'], p['outputs'][0]['sha256'])
        room['dependency_hashes'] = {'bird-1': p['outputs'][0]['sha256']}
        self.save(p)
        self.assertTrue(tool.check(self.root)['records_ready_for_human_review'])
        del room['dependency_hashes']
        self.save(p)
        self.assertTrue(any('missing/stale dependency hash' in b for b in tool.check(self.root)['blockers']))

    def test_real_file_dimensions_enforced_not_claimed_metadata(self):
        project = self.project()
        project['resolution_mode'] = '4k'
        self.save(project)
        p = self.ready()
        path = self.write('outputs/birdseye/bird.txt', png(1920, 1080))
        p['outputs'][0].update(sha256=tool.digest_file(path), pixel_dimensions_actual=[3840, 2160])
        self.save(p)
        report = tool.check(self.root)
        self.assertFalse(report['records_ready_for_human_review'])
        self.assertEqual(report['image_dimensions_read']['bird-1'], [1920, 1080])
        self.assertTrue(any('do not match required' in b for b in report['blockers']))

    def test_unsupported_and_truncated_png_are_blocked(self):
        for data in (b'GIF89a', png()[:24], png()[:-1], png()[:-12]):
            with self.subTest(length=len(data)):
                p = self.ready()
                path = self.write('outputs/birdseye/bird.txt', data)
                p['outputs'][0]['sha256'] = tool.digest_file(path)
                self.save(p)
                self.assertTrue(any('dimensions unavailable' in b for b in tool.check(self.root)['blockers']))

    def test_panorama_dimension_reader_and_png_crc(self):
        path = self.write('outputs/panoramas/sphere.png', png(4096, 2048))
        self.assertEqual(tool.read_dimensions(path), (4096, 2048))
        damaged = bytearray(png()); damaged[20] ^= 1
        path.write_bytes(damaged)
        with self.assertRaises(tool.ImageFormatError):
            tool.read_dimensions(path)

    def test_panorama_check_enforces_4096_by_2048(self):
        project = self.project()
        project['resolution_mode'] = '4k'
        self.save(project)
        p = self.ready()
        path = self.write('outputs/panoramas/living.png', png())
        pano = dict(p['outputs'][0], id='pano-1', kind='panorama', target='Living-360',
                    file='outputs/panoramas/living.png', sha256=tool.digest_file(path),
                    depends_on_outputs=['bird-1'], dependency_hashes={'bird-1': p['outputs'][0]['sha256']})
        pano['based_on'] = dict(pano['based_on'], birdseye_id='bird-1')
        p['outputs'].append(pano)
        p['requested_outputs']['panoramas'] = ['Living-360']
        p['gates']['panoramas'].update(status='pass', evidence=['evidence/review.txt'])
        self.save(p)
        self.assertTrue(any('required (4096, 2048)' in b for b in tool.check(self.root)['blockers']))
        path.write_bytes(png(4096, 2048))
        pano['sha256'] = tool.digest_file(path)
        self.save(p)
        self.add_output_qa('pano-1')
        self.assertTrue(tool.check(self.root)['records_ready_for_human_review'])

    def test_each_output_requires_current_structure_style_and_pixel_qa(self):
        self.ready()
        qa = tool.read_json(self.root, 'state/qa.json')
        qa['checks'] = [q for q in qa['checks'] if q['dimension'] != 'style']
        tool.atomic_json(self.root, 'state/qa.json', qa)
        report = tool.check(self.root)
        self.assertTrue(any('QA coverage: style' in b for b in report['blockers']))

    def test_one_images_qa_cannot_cover_another_image(self):
        p = self.ready()
        path = self.write('outputs/rooms/second.png', png())
        second = dict(p['outputs'][0], id='room-2', kind='room', target='Bedroom',
                      file='outputs/rooms/second.png', sha256=tool.digest_file(path),
                      depends_on_outputs=['bird-1'], dependency_hashes={'bird-1': p['outputs'][0]['sha256']})
        second['based_on'] = dict(second['based_on'], birdseye_id='bird-1')
        p['outputs'].append(second)
        self.save(p)
        report = tool.check(self.root)
        self.assertEqual(report['errors'], [])
        self.assertTrue(any('Output room-2: missing current pass/closed QA coverage' in b for b in report['blockers']))

    def test_panorama_requires_its_own_viewer_dimension(self):
        p = self.ready()
        path = self.write('outputs/panoramas/pano.png', png(4096, 2048))
        pano = dict(p['outputs'][0], id='pano-2', kind='panorama', target='Living',
                    file='outputs/panoramas/pano.png', sha256=tool.digest_file(path),
                    depends_on_outputs=['bird-1'], dependency_hashes={'bird-1': p['outputs'][0]['sha256']})
        pano['based_on'] = dict(pano['based_on'], birdseye_id='bird-1')
        p['outputs'].append(pano)
        self.save(p)
        self.add_output_qa('pano-2')
        qa = tool.read_json(self.root, 'state/qa.json')
        qa['checks'] = [q for q in qa['checks'] if q['dimension'] != 'panorama']
        tool.atomic_json(self.root, 'state/qa.json', qa)
        self.assertTrue(any('QA coverage: panorama' in b for b in tool.check(self.root)['blockers']))

    def test_old_qa_hash_and_snapshot_are_retained_but_not_coverage(self):
        for key, value in (('output_sha256', '0' * 64), ('snapshot_id', 'sha256:old')):
            self.ready()
            qa = tool.read_json(self.root, 'state/qa.json')
            qa['checks'][0][key] = value
            tool.atomic_json(self.root, 'state/qa.json', qa)
            report = tool.check(self.root)
            self.assertEqual(report['errors'], [])
            self.assertTrue(any('QA coverage: structure' in b for b in report['blockers']))

    def test_critical_recheck_requires_dimension_and_current_hash(self):
        for changes in ({'dimension': 'style'}, {'output_sha256': '0' * 64}, {'snapshot_id': 'sha256:old'}):
            self.ready()
            qa = tool.read_json(self.root, 'state/qa.json')
            original = qa['checks'][0]
            recheck = dict(original, id='qa-recheck', **changes)
            original.update(result='fail', repair_status='closed', after_evidence=['evidence/review.txt'], recheck_id='qa-recheck')
            qa['checks'].append(recheck)
            tool.atomic_json(self.root, 'state/qa.json', qa)
            self.assertTrue(any('unresolved critical' in b for b in tool.check(self.root)['blockers']))

    def test_jpeg_marker_dimension_read_and_truncation(self):
        def segment(marker, body):
            return b'\xff' + bytes([marker]) + struct.pack('>H', len(body) + 2) + body
        # Marker-framed fixture only, not a fully decoded JPEG; tests parser boundaries.
        data = (b'\xff\xd8' + segment(0xc0, struct.pack('>BHHB', 8, 2160, 3840, 1) + b'\x01\x11\x00')
                + segment(0xda, b'\x01\x01\x00\x00\x3f\x00') + b'\x01\xff\x00\x02\xff\xd9')
        path = self.write('outputs/birdseye/header.jpg', data)
        self.assertEqual(tool.read_dimensions(path), (3840, 2160))
        for end in (1, 5, 10, len(data) - 1, len(data) - 2):
            path.write_bytes(data[:end])
            with self.assertRaises(tool.ImageFormatError):
                tool.read_dimensions(path)

    def test_handoff_is_unique_and_contains_pending_state(self):
        one = tool.handoff(self.root)['handoff']
        two = tool.handoff(self.root)['handoff']
        self.assertNotEqual(one, two)
        first = (self.root / one).read_text()
        self.assertIn('intake: pending', first)
        self.assertIn('No CAD parsing or visual geometry validation', first)
        self.assertIn('Authorization record', first)
        self.assertTrue((self.root / two).exists())


if __name__ == '__main__':
    unittest.main()
