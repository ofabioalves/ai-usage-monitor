import json
import posixpath
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parent.parent
PLUGIN = ROOT / "ulanzi-plugin/com.ulanzi.aiusagemonitor.ulanziPlugin"
OUTPUT = PLUGIN.with_suffix(".ulanziPlugin.zip")
LICENSES = ("ulanzi-node", "ulanzi-html", "ws", "resvg")
FIXED_PATHS = {
    "manifest.json", "package.json", "en.json", "pt_PT.json", "THIRD_PARTY_NOTICES.md",
    "dist/resvg.wasm", "resources/offline.png",
    *(f"dist/licenses/{name}.txt" for name in LICENSES),
}


class InspectorResources(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = set()

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "script" and "src" in attributes:
            self.paths.add(attributes["src"])
        elif tag == "link" and attributes.get("rel") == "stylesheet":
            self.paths.add(attributes["href"])


def collect_files():
    manifest = json.loads((PLUGIN / "manifest.json").read_text(encoding="utf-8"))
    paths = FIXED_PATHS | {manifest["CodePath"], manifest["Icon"], manifest["CategoryIcon"]}
    for action in manifest["Actions"]:
        inspector = action["PropertyInspectorPath"]
        paths.update((inspector, action["Icon"]))
        paths.update(state["Image"] for state in action["States"])
        resources = InspectorResources()
        resources.feed((PLUGIN / inspector).read_text(encoding="utf-8"))
        paths.update(posixpath.normpath(posixpath.join(posixpath.dirname(inspector), asset))
                     for asset in resources.paths)
    files = {}
    for relative in sorted(paths):
        asset = PLUGIN / relative
        if not asset.resolve().is_relative_to(PLUGIN) or not asset.is_file():
            raise ValueError(f"Recurso ausente ou fora da pasta do plugin: {relative}")
        files[str(PurePosixPath(PLUGIN.name) / relative)] = asset
    return files


def package():
    files = collect_files()
    with NamedTemporaryFile(dir=OUTPUT.parent, suffix=".tmp", delete=False) as temp:
        temporary = Path(temp.name)
    try:
        with ZipFile(temporary, "w", ZIP_DEFLATED) as archive:
            for member, file in files.items():
                archive.write(file, member)
        with ZipFile(temporary) as archive:
            if archive.testzip() is not None or set(archive.namelist()) != set(files):
                raise ValueError("Os recursos no ZIP não correspondem ao pacote validado.")
        temporary.replace(OUTPUT)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"{OUTPUT} ({len(files)} arquivos, {OUTPUT.stat().st_size} bytes)")


if __name__ == "__main__":
    package()
