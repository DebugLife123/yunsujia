"""Offline local-profile regression; never contacts a model or image service."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

skill = Path(__file__).resolve().parents[1] / 'vendor' / 'cad-visual-consistency'
sys.path[:0] = [str(skill / 'tests'), str(skill / 'scripts')]
import test_portable_relay as fixtures
import relay
from project_tool import atomic_json, digest_file


class LocalRelay(unittest.TestCase):
    def setUp(self):
        upstream = fixtures.Relay('test_private_dispatch_and_room_review')
        upstream.setUp()
        self.addCleanup(upstream.doCleanups)
        self.f, self.root = upstream.f, upstream.root
        project = self.f.f.project()
        proof = 'evidence/local-run.json'
        self.receipt = dict(schema_version=1, executionProfile='local_test_no_cost', generation=True,
                            service=relay.settings()[0], model='fixture', inputFiles=[dict(
                                relative='inputs/fixture.pdf', sha256=digest_file(self.root/'inputs/fixture.pdf'))])
        atomic_json(self.root, proof, self.receipt)
        project['authorization'] = dict(execution_profile='local_test_no_cost', external_upload_approved=True,
                                        service=relay.settings()[0], model='fixture', approval_evidence=proof,
                                        approval_sha256=digest_file(self.root/proof))
        self.f.f.save(project)

    def test_dispatch_without_price_fields(self):
        t = self.f.raw('begin', view='birdseye')
        self.assertTrue(t.get('dispatch'), t)
        with patch.object(relay, 'send', return_value=fixtures.picture(1)) as send:
            result = relay.render(self.root, t['ticket'])
            self.assertEqual(result['next'], 'review')
            with self.assertRaises(ValueError):
                relay.render(self.root, t['ticket'])
            send.assert_called_once()
        self.assertNotIn('paid_cost_used', self.f.f.project()['authorization'])

    def test_reject_changed_source_or_receipt(self):
        project = self.f.f.project()
        src = self.root/'inputs/fixture.pdf'
        original = src.read_bytes()
        src.write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'drawings changed'):
            relay.authorize(self.root, project)
        src.write_bytes(original)
        atomic_json(self.root, 'evidence/local-run.json', dict(self.receipt, generation=False))
        with self.assertRaisesRegex(ValueError, 'receipt changed'):
            relay.authorize(self.root, project)
