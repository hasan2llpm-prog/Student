import random
import tempfile
import unittest
import zipfile
from pathlib import Path
from generate_student_delta import generate, apply_delta

class StudentDeltaTests(unittest.TestCase):
    def test_exact_bytes_and_reject_wrong_base_or_corruption(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            old = root / "old.apk"
            new = root / "Student-v2.11.4.apk"
            unchanged = random.Random(123).randbytes(1_000_000)
            for path, version in ((old, b"old"), (new, b"new")):
                with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
                    archive.writestr("classes.dex", version * 1000)
                    archive.writestr("lib/arm64-v8a/libstudent.so", unchanged)
                    archive.writestr("resources.arsc", version * 500)
            patch, metadata = generate(old, new, 54, 55, root / "delta")
            self.assertTrue(metadata.is_file())
            self.assertLess(patch.stat().st_size, new.stat().st_size)
            rebuilt = root / "rebuilt.apk"
            apply_delta(old, patch, rebuilt)
            self.assertEqual(new.read_bytes(), rebuilt.read_bytes())
            wrong = root / "wrong.apk"
            wrong.write_bytes(old.read_bytes() + b"changed")
            with self.assertRaises(ValueError):
                apply_delta(wrong, patch, rebuilt)
            corrupt = root / "corrupt.sdp"
            data = bytearray(patch.read_bytes())
            data[-1] ^= 1
            corrupt.write_bytes(data)
            with self.assertRaises(ValueError):
                apply_delta(old, corrupt, rebuilt)

    def test_skip_patch_without_enough_savings(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            old, new = root / "old.apk", root / "new.apk"
            for index, path in enumerate((old, new)):
                with zipfile.ZipFile(path, "w", zipfile.ZIP_STORED) as archive:
                    archive.writestr("classes.dex", random.Random(index).randbytes(200_000))
            self.assertIsNone(generate(old, new, 54, 55, root / "delta"))
            self.assertEqual([], list((root / "delta").iterdir()))

if __name__ == "__main__":
    unittest.main()
