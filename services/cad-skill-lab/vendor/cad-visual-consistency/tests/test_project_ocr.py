import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import test_project_tool as fixtures
from local_pdf_review import ProjectOCR


class PrivateCache(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.reader = self.root/"reader"
        self.reader.write_bytes(b"reader v1")
        proc = patch("local_pdf_review.subprocess.run")
        proc.start().return_value = Mock(stdout=b"", stderr=b"render-v1")
        self.addCleanup(proc.stop)

    def project(self, name):
        root = self.root/name
        fixtures.tool.init_project(root, name, recognition=True)
        return root

    def test_only_matching_project_source_rotation_and_reader_reuse(self):
        a, b = self.project("a"), self.project("b")
        compute = Mock(return_value=["sample"])
        for root, source, angle, expected in [(a,"one",0,1),(a,"one",0,1),(a,"two",0,2),
                                               (a,"one",90,3),(b,"one",0,4)]:
            ProjectOCR(root,source,self.reader,angle).fetch("tiles",9,compute)
            self.assertEqual(compute.call_count,expected)
        self.reader.write_bytes(b"reader v2")
        ProjectOCR(a,"one",self.reader,0).fetch("tiles",9,compute)
        self.assertEqual(compute.call_count,5)

    def test_damaged_entry_recomputes_and_failed_read_can_retry(self):
        root = self.project("a")
        cache = ProjectOCR(root,"one",self.reader,0)
        op = ["region",1,2,3,4]
        with self.assertRaises(ValueError):
            cache.fetch(op,1,Mock(side_effect=ValueError("reader failed")))
        self.assertEqual(cache.fetch(op,1,lambda:["A"]),["A"])
        path = next((root/"state/pdf-review-cache").glob("*.json"))
        entry = json.loads(path.read_text())
        entry["rows"] = ["damaged"]
        path.write_text(json.dumps(entry))
        self.assertEqual(cache.fetch(op,1,lambda:["B"]),["B"])
        self.assertEqual(cache.fetch(op,1,lambda:None),["B"])
