"""Safety and inventory regressions; real PDF extraction is separately exercised."""
import contextlib
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("prepare_corpus", Path(__file__).resolve().parents[1] / "scripts/prepare-report-training-corpus.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class CorpusInventoryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="system-test-corpus-")
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.source = self.base / "source"
        self.source.mkdir()
        (self.source / "1、测试项目").mkdir()
        self.original = self.source / "1、测试项目" / "测试可研.txt"
        self.original.write_text("[系统测试] Only a test fixture, not a report.", encoding="utf-8")

    def invoke(self, output, *args):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return module.main(["--input", str(self.source), "--output", str(output), *args])

    def test_existing_output_is_never_overwritten(self):
        output = self.base / "out"
        output.mkdir()
        marker = output / "keep.txt"
        marker.write_text("keep", encoding="utf-8")
        before = module.digest(self.original)
        with self.assertRaises(SystemExit) as exc:
            self.invoke(output)
        self.assertEqual(exc.exception.code, 2)
        self.assertEqual(marker.read_text(encoding="utf-8"), "keep")
        self.assertEqual(before, module.digest(self.original))

    def test_output_inside_originals_is_rejected(self):
        output = self.source / "new-output"
        with self.assertRaises(SystemExit):
            self.invoke(output)
        self.assertFalse(output.exists())

    def test_no_match_does_not_create_output(self):
        output = self.base / "out"
        with self.assertRaises(SystemExit):
            self.invoke(output, "--directory-pattern", "^99、")
        self.assertFalse(output.exists())

    def test_scope_roles_hashes_and_no_automatic_approval(self):
        other = self.source / "会议纪要"
        other.mkdir()
        (other / "不在范围.txt").write_text("excluded", encoding="utf-8")
        second = self.source / "2、测试项目"
        second.mkdir()
        (second / "备案附件.txt").write_bytes(self.original.read_bytes())
        output = self.base / "out"
        before = module.digest(self.original)
        self.assertEqual(self.invoke(output), 0)
        result = json.loads((output / "inventory.json").read_text(encoding="utf-8"))
        self.assertEqual(result["summary"]["projects"], 2)
        self.assertEqual(result["summary"]["files"], 2)
        self.assertEqual(result["summary"]["roles"], {"report": 1, "filing": 1})
        self.assertEqual(len(result["exactDuplicateGroups"]), 1)
        self.assertFalse(result["trainingStarted"])
        self.assertFalse(result["automaticApproval"])
        self.assertTrue(all(x.get("sourceHashVerifiedAfterRead", True) for x in result["files"]))
        self.assertEqual(before, module.digest(self.original))
        self.assertEqual((output / ".gitignore").read_text(encoding="utf-8"), "*\n")

    def test_custom_patterns_apply(self):
        output = self.base / "out"
        self.assertEqual(self.invoke(output, "--report-pattern", "^never-match$"), 0)
        result = json.loads((output / "inventory.json").read_text(encoding="utf-8"))
        self.assertEqual(result["summary"]["roles"], {"other_attachment": 1})


if __name__ == "__main__":
    unittest.main()
