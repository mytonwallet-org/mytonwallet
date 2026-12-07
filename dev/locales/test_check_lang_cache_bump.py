import subprocess
import tempfile
import unittest
from pathlib import Path

import check_lang_cache_bump as bump

LANG_CACHE = "export const LANG_CACHE_NAME = 'mtw-lang-{}';\n"


class LangCacheBumpTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.git("init", "-q", "-b", "master")
        self.base = self.commit({"src/i18n/langCache.ts": LANG_CACHE.format(410), "src/i18n/en.yaml": "Buy: Buy\n",
                                 "src/i18n/ru.yaml": "Buy: Купить\n", "src/i18n/de.yaml": "Buy: Kaufen\n"})

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.root), *args], check=True, capture_output=True,
                              text=True).stdout.strip()

    def commit(self, files):
        for name, text in files.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        self.git("add", "-A")
        self.git("-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-q", "-m", "Change")
        return self.git("rev-parse", "HEAD")

    def test_fails_a_changed_pack_that_keeps_the_version_and_names_it(self):
        self.commit({"src/i18n/ru.yaml": "Buy: Купить сейчас\n"})

        problem = bump.find_problem(self.root, self.base)

        self.assertIn("src/i18n/ru.yaml", problem)
        self.assertIn("above 410", problem)

    def test_passes_a_changed_pack_with_a_greater_version(self):
        self.commit({"src/i18n/ru.yaml": "Buy: Купить сейчас\n",
                     "src/i18n/langCache.ts": LANG_CACHE.format(411)})

        self.assertIsNone(bump.find_problem(self.root, self.base))

    def test_passes_english_alone_and_files_outside_the_packs(self):
        self.commit({"src/i18n/en.yaml": "Buy: Buy now\n", "src/i18n/README.md": "Packs\n", "src/home.ts": "x\n"})

        self.assertIsNone(bump.find_problem(self.root, self.base))

    def test_passes_a_base_without_the_version_file(self):
        self.git("rm", "-q", "src/i18n/langCache.ts")
        old_base = self.commit({"src/config.ts": LANG_CACHE.format(410)})
        self.commit({"src/i18n/ru.yaml": "Buy: Купить сейчас\n",
                     "src/i18n/langCache.ts": LANG_CACHE.format(410)})

        self.assertIsNone(bump.find_problem(self.root, old_base))

    def test_fails_a_merge_whose_version_master_reached_meanwhile(self):
        # Another pull request raised the version on master while this one changed a pack and raised it alike
        master = self.commit({"src/i18n/de.yaml": "Buy: Jetzt kaufen\n",
                              "src/i18n/langCache.ts": LANG_CACHE.format(411)})
        self.git("checkout", "-q", "-b", "change", self.base)
        self.commit({"src/i18n/ru.yaml": "Buy: Купить сейчас\n",
                     "src/i18n/langCache.ts": LANG_CACHE.format(411)})
        self.git("checkout", "-q", "--detach", master)
        self.git("-c", "user.email=test@example.com", "-c", "user.name=Test", "merge", "-q", "--no-ff", "-m",
                 "Merge", "change")

        problem = bump.find_problem(self.root, "HEAD^1")

        self.assertIn("src/i18n/ru.yaml", problem)
        self.assertIn("above 411", problem)


if __name__ == "__main__":
    unittest.main()
