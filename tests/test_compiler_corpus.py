"""The ChocoPy reference corpus (tests/compiler/pa1-pa3) against the compiler.

pa1  the parser:       `chocopy f.py --ast`   equals f.py.ast
pa2  the type checker: `chocopy f.py --typed` equals f.py.ast.typed
pa3  code generation:  `chocopy f.py exe && ./exe` prints the expected output. A program may end
     with cases in comments: `#!`, the lines to give it on standard input, `#<->#`, the output
     it must print, `#<->#` (repeatable). Without them, f.py.ast.typed.s.result is the output
     for empty input.

Error *messages* are compared by presence only: the compiler deliberately rewrote them into
plain English (the playground's "human-readable errors"); where an error is and what kind it
is still has to match. Cases in known-differences.toml are expected to differ, each with its
reason; a listed case that starts matching fails too, so the list stays true.

    CHOCOPY=path/to/chocopy python3 -m unittest tests.test_compiler_corpus   (default: builds it)
pa3 needs Linux or macOS on x86-64 and a C compiler (`cc`) to link.
"""

import json
import os
import platform
import re
import subprocess
import tempfile
import tomllib
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent / "compiler"
ROOT = HERE.parent.parent / "typed-python-compiler"
KNOWN = tomllib.loads((HERE / "known-differences.toml").read_text())


def compiler() -> str:
    if os.environ.get("CHOCOPY"):
        return os.environ["CHOCOPY"]
    subprocess.run(["cargo", "build", "--release", "--quiet"], cwd=ROOT, check=True)
    return str(ROOT / "target/release/chocopy")


def normalize(node):
    """Messages count by presence; everything else (kinds, locations, types) exactly."""
    if isinstance(node, dict):
        return {k: ("<message>" if k in ("errorMsg", "message") else normalize(v)) for k, v in node.items()}
    if isinstance(node, list):
        return [normalize(v) for v in node]
    return node


def runs(py: Path) -> list[tuple[str, str]] | None:
    """(stdin, expected stdout) pairs for a pa3 program, or None if it has no expectation."""
    text = py.read_text()
    uncomment = lambda block: "".join(line[1:] + "\n" for line in block.splitlines())
    cases = re.findall(r"^#!\n(.*?)^#<->#\n(.*?)^#<->#", text, re.M | re.S)
    if cases:
        return [(uncomment(i), uncomment(o)) for i, o in cases]
    result = Path(str(py) + ".ast.typed.s.result")
    return [("", result.read_text())] if result.exists() else None


class Corpus(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.chocopy = compiler()

    def check_json(self, pa: str, flag: str, ext: str):
        cases = sorted(p for p in (HERE / pa).glob("*.py") if Path(str(p) + ext).exists())
        self.assertGreater(len(cases), 20)
        known = KNOWN.get(pa, {})
        for py in cases:
            with self.subTest(case=py.name):
                out = subprocess.run([self.chocopy, str(py), flag], capture_output=True, text=True, timeout=30)
                same = normalize(json.loads(out.stdout)) == normalize(json.loads(Path(str(py) + ext).read_text()))
                if py.name in known:
                    self.assertFalse(same, f"{py.name} matches now: remove it from known-differences.toml")
                else:
                    self.assertTrue(same, f"{py.name}: {flag} differs from {py.name}{ext}")

    def test_pa1_parser(self):
        self.check_json("pa1", "--ast", ".ast")

    def test_pa2_type_checker(self):
        self.check_json("pa2", "--typed", ".ast.typed")

    @unittest.skipUnless(platform.machine().lower() in ("x86_64", "amd64") and platform.system() in ("Linux", "Darwin"),
                         "pa3 runs native x86-64 executables")
    def test_pa3_programs(self):
        cases = [(py, runs(py)) for py in sorted((HERE / "pa3").glob("*.py"))]
        cases = [(py, r) for py, r in cases if r is not None]
        self.assertGreater(len(cases), 60)
        known = KNOWN.get("pa3", {})
        with tempfile.TemporaryDirectory() as tmp:
            for py, expected in cases:
                with self.subTest(case=py.name):
                    exe = Path(tmp) / py.stem
                    built = subprocess.run([self.chocopy, str(py), str(exe)], capture_output=True, text=True, timeout=60)
                    self.assertEqual(built.returncode, 0, f"{py.name} did not compile: {built.stderr[-500:]}")
                    outputs = []
                    for stdin, _ in expected:
                        try:
                            run = subprocess.run([str(exe)], input=stdin, capture_output=True, text=True, timeout=20)
                            outputs.append(run.stdout)
                        except subprocess.TimeoutExpired:
                            outputs.append("<timed out after 20 s>")
                    same = outputs == [o for _, o in expected]
                    if py.name in known:
                        self.assertFalse(same, f"{py.name} matches now: remove it from known-differences.toml")
                    else:
                        self.assertEqual(outputs, [o for _, o in expected], f"{py.name} printed something else")


if __name__ == "__main__":
    unittest.main()
