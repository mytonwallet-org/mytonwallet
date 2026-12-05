"""Apply the private storefront fields to an already built Chromium extension ZIP."""

import json
import re
import struct
import sys
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import urlsplit

FIELDS = {"name": 75, "description": 132, "short_name": 12}
LOCALES = set((
    "ar am bg bn ca cs da de el en en_AU en_GB en_US es es_419 et fa fi fil fr gu he hi hr hu id it ja "
    "kn ko lt lv ml mr ms nl no pl pt_BR pt_PT ro ru sk sl sr sv sw ta te th tr uk vi zh_CN zh_TW"
).split())
PNG = b"\x89PNG\r\n\x1a\n"


def apply_listing(root, archive):
    with zipfile.ZipFile(archive) as source:
        manifest = json.loads(source.read("manifest.json"))
        if len(set(source.namelist())) != len(source.namelist()):
            raise ValueError("Duplicate extension ZIP entries")
        changes = {}
        translations = {}
        for folder in sorted((root / "metadata").iterdir()):
            if folder.name.replace("-", "_") not in LOCALES:
                raise ValueError("Invalid Chromium locale")
            locale = folder.name.replace("-", "_")
            if locale in translations:
                raise ValueError("Duplicate Chromium locale")
            fields = {}
            for file in sorted(folder.iterdir()):
                field = file.stem
                if file.suffix != ".txt" or field not in FIELDS:
                    raise ValueError("Unexpected Chromium metadata field")
                value = file.read_text(encoding="utf-8").removesuffix("\n")
                if not value.strip() or len(value) > FIELDS[field] or any(ord(c) < 32 for c in value) or "__MSG_" in value:
                    raise ValueError(f"Invalid Chromium {field}")
                fields[field] = value
            translations[locale] = fields
        base = translations.get("en_US", {})
        if not {"name", "description"} <= base.keys():
            raise ValueError("Missing en-US name or description")
        if any(fields.keys() - base.keys() for fields in translations.values()):
            raise ValueError("Localized field has no en-US fallback")
        if len(translations) == 1:
            manifest.update(base)
        else:
            manifest["default_locale"] = "en_US"
            for field in base:
                manifest[field] = f"__MSG_listing_{field}__"
            for locale, fields in translations.items():
                entry = f"_locales/{locale}/messages.json"
                messages = json.loads(source.read(entry)) if entry in source.namelist() else {}
                for field, value in fields.items():
                    messages[f"listing_{field}"] = {"message": value.replace("$", "$$")}
                changes[entry] = json.dumps(messages, ensure_ascii=False).encode()
        homepage = root / "homepage_url.txt"
        if homepage.exists():
            url = homepage.read_text().strip()
            parsed = urlsplit(url)
            if parsed.scheme != "https" or not parsed.hostname or parsed.username or any(c.isspace() for c in url):
                raise ValueError("Invalid extension homepage")
            manifest["homepage_url"] = url
        icons = root / "icons"
        if icons.exists():
            for icon in sorted(icons.iterdir()):
                if not re.fullmatch(r"[1-9][0-9]{0,3}\.png", icon.name):
                    raise ValueError("Use the icon size as the PNG filename")
                size = int(icon.stem)
                data = icon.read_bytes()
                if not data.startswith(PNG) or data[12:16] != b"IHDR" or struct.unpack(">II", data[16:24]) != (size, size):
                    raise ValueError("Extension icon dimensions differ from its filename")
                current = manifest["icons"].get(str(size))
                if current in source.namelist() and source.read(current) == data:
                    continue
                entry = f"listing-icons/{size}.png"
                manifest["icons"][str(size)] = entry
                changes[entry] = data
        presentation = {key: manifest[key] for key in (*FIELDS, "icons", "default_locale", "homepage_url") if key in manifest}
        if manifest != json.loads(source.read("manifest.json")):
            changes["manifest.json"] = json.dumps(manifest, ensure_ascii=False, indent=2).encode()
        if all(name in source.namelist() and source.read(name) == data for name, data in changes.items()):
            return presentation
        with tempfile.NamedTemporaryFile(dir=archive.parent, delete=False) as target:
            temporary = Path(target.name)
        try:
            with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED) as output:
                for info in source.infolist():
                    if info.filename not in changes:
                        output.writestr(info, source.read(info))
                for name, data in changes.items():
                    info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                    output.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
            temporary.replace(archive)
        finally:
            temporary.unlink(missing_ok=True)
    return presentation


if __name__ == "__main__":
    presentation = apply_listing(Path(sys.argv[1]), Path(sys.argv[2]))
    if len(sys.argv) == 4:
        Path(sys.argv[3]).write_text(json.dumps(presentation), encoding="utf-8")
