import json
from pathlib import Path
import tempfile
import unittest
import zipfile

from deploy.chromiumListing import apply_listing


class ChromiumListingTest(unittest.TestCase):
    def test_only_approved_presentation_is_packaged(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            for locale, description in [('en-US', 'Wallet $5'), ('fr', 'Portefeuille')]:
                folder = root / 'metadata' / locale
                folder.mkdir(parents=True)
                (folder / 'description.txt').write_text(description)
            (root / 'metadata/en-US/name.txt').write_text('Wallet')
            (root / 'edge-review-notes').mkdir()
            (root / 'edge-review-notes/1.txt').write_text('private')
            archive = root / 'extension.zip'
            with zipfile.ZipFile(archive, 'w') as package:
                package.writestr('manifest.json', json.dumps({'version': '2', 'permissions': ['storage'], 'icons': {}}))
                package.writestr('worker.js', b'unchanged')
            apply_listing(root, archive)
            with zipfile.ZipFile(archive) as package:
                self.assertEqual(set(package.namelist()), {'worker.js', 'manifest.json', '_locales/en_US/messages.json', '_locales/fr/messages.json'})
                manifest = json.loads(package.read('manifest.json'))
                self.assertEqual(manifest['default_locale'], 'en_US')
                self.assertEqual(manifest['description'], '__MSG_listing_description__')
                self.assertEqual(manifest['permissions'], ['storage'])
                self.assertEqual(json.loads(package.read('_locales/en_US/messages.json'))['listing_description']['message'], 'Wallet $$5')
                self.assertEqual(package.read('worker.js'), b'unchanged')
            before = archive.read_bytes()
            (root / 'metadata/en-US/description.txt').write_text('x' * 133)
            with self.assertRaises(ValueError):
                apply_listing(root, archive)
            self.assertEqual(archive.read_bytes(), before)
