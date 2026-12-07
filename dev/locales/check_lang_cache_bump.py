#!/usr/bin/env python3
"""Fail a change to a downloaded language pack that keeps the version of the packs' cache.

The web app downloads every pack but English and caches it under `LANG_CACHE_NAME` of `src/i18n/langCache.ts`, so
changed texts reach the people who have the pack cached only under a greater number (docs/i18n.md).
"""

import argparse
import re
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
# `*` stops at a slash only with the glob magic; a folder keeps a part of every pack
PACKS = (":(glob)src/i18n/*.yaml", ":(glob)src/i18n/*/*.yaml")
# English is bundled with the app, never downloaded
BUNDLED_NAME = "en.yaml"
LANG_CACHE_FILE = "src/i18n/langCache.ts"
CACHE_NAME = re.compile(r"LANG_CACHE_NAME = '[^']*?(\d+)'")


def git(root, *args):
    return subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True, text=True).stdout


def read_version(root, commit):
    try:
        source = git(root, "show", f"{commit}:{LANG_CACHE_FILE}")
    except subprocess.CalledProcessError:
        # A base that keeps the version elsewhere has no number to compare
        return None
    match = CACHE_NAME.search(source)
    return int(match.group(1)) if match else None


def find_problem(root, base):
    """Why the change from the merge base of `base` and HEAD fails, or None when it passes"""
    since = git(root, "merge-base", base, "HEAD").strip()
    changed = [path for path in git(root, "diff", "--name-only", "--no-renames", since, "HEAD", "--", *PACKS).split()
               if Path(path).name != BUNDLED_NAME]
    if not changed:
        return None
    before, after = read_version(root, since), read_version(root, "HEAD")
    if after is None:
        return f"{LANG_CACHE_FILE} has no LANG_CACHE_NAME ending in a number"
    if before is None or after > before:
        return None
    return (f"{', '.join(changed)} changed, so raise the number of LANG_CACHE_NAME in {LANG_CACHE_FILE} "
            f"above {before}: people who have a pack cached under that number keep its old texts (docs/i18n.md)")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("base", help="The commit the change goes into, such as origin/master, or HEAD^1 in a "
                                     "pull request's merge commit")
    problem = find_problem(REPO_ROOT, parser.parse_args().base)
    if problem:
        print(problem, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
