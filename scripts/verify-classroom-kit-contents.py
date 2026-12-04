"""Compare a local classroom archive or extracted kit with its source kit."""

import argparse
import hashlib
import os
from pathlib import Path
from stat import S_IMODE, S_ISDIR, S_ISLNK, S_ISREG
from tarfile import open as open_tar
from zipfile import ZipFile


INVENTORY = Path("Arduino/data/inventory.yaml")
ARCHIVE_ROOT = "Arduino Blocks Lab Classroom Pilot"


def digest(stream, prefix=b""):
    checksum = hashlib.sha256(prefix)
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        checksum.update(block)
    return checksum.hexdigest()


def manifest(root):
    entries = {}
    for path in root.rglob("*"):
        relative = path.relative_to(root)
        if path.is_symlink():
            destination = os.readlink(path)
            if os.path.isabs(destination):
                raise ValueError(f"Absolute symlink: {relative}")
            path.resolve(strict=True).relative_to(root)
            entries[relative] = ("symlink", destination)
        elif path.is_dir():
            entries[relative] = ("directory",)
        elif path.is_file():
            with path.open("rb") as stream:
                entries[relative] = ("file", S_IMODE(path.stat().st_mode), digest(stream))
        else:
            raise ValueError(f"Unsupported file: {relative}")
    return entries


def zip_manifest(path):
    entries = {}
    names = set()
    with ZipFile(path) as archive:
        for info in archive.infolist():
            name = info.filename
            parts = name.removesuffix("/").split("/")
            if info.orig_filename != name or any(part in {"", ".", ".."} for part in parts):
                raise ValueError(f"Invalid archive path: {info.orig_filename!r}")
            if name in names:
                raise ValueError(f"Duplicate archive path: {name}")
            names.add(name)
            mode = info.external_attr >> 16
            if parts[0] == "__MACOSX":
                # ditto stores AppleDouble resource metadata separately from the payload.
                if S_ISDIR(mode) and (len(parts) == 1 or parts[1] == ARCHIVE_ROOT):
                    continue
                if S_ISREG(mode) and parts[-1].startswith("._") and parts[1] in {
                    ARCHIVE_ROOT, "._" + ARCHIVE_ROOT
                }:
                    continue
                raise ValueError(f"Unexpected metadata entry: {name}")
            if parts[0] != ARCHIVE_ROOT:
                raise ValueError(f"Unexpected archive entry: {name}")
            if len(parts) == 1 and S_ISDIR(mode):
                continue
            relative = Path(*parts[1:])
            if relative in entries:
                raise ValueError(f"Duplicate archive payload: {name}")
            if S_ISDIR(mode):
                entries[relative] = ("directory",)
            elif S_ISLNK(mode):
                entries[relative] = ("symlink", os.fsdecode(archive.read(info)))
            elif S_ISREG(mode):
                with archive.open(info) as stream:
                    entries[relative] = ("file", S_IMODE(mode), digest(stream))
            else:
                raise ValueError(f"Unsupported archive entry: {name}")
    return entries


def tar_manifest(path):
    entries = {}
    names = set()
    with open_tar(path, "r|xz") as archive:
        for item in archive:
            name = item.name
            parts = name.removesuffix("/").split("/")
            if any(part in {"", ".", ".."} for part in parts):
                raise ValueError(f"Invalid archive path: {name!r}")
            if name in names:
                raise ValueError(f"Duplicate archive path: {name}")
            names.add(name)
            if name == "._" + ARCHIVE_ROOT and item.isfile():
                with archive.extractfile(item) as stream:
                    if stream.read(4) == b"\x00\x05\x16\x07":
                        continue
            if parts[0] != ARCHIVE_ROOT:
                raise ValueError(f"Unexpected archive entry: {name}")
            if len(parts) == 1 and item.isdir():
                continue
            relative = Path(*parts[1:])
            if relative in entries:
                raise ValueError(f"Duplicate archive payload: {name}")
            if item.isfile():
                with archive.extractfile(item) as stream:
                    prefix = stream.read(4) if relative.name.startswith("._") else b""
                    if prefix == b"\x00\x05\x16\x07":
                        # macOS tar stores AppleDouble metadata beside the payload.
                        continue
                    entries[relative] = ("file", S_IMODE(item.mode), digest(stream, prefix))
            elif item.isdir():
                entries[relative] = ("directory",)
            elif item.issym():
                entries[relative] = ("symlink", item.linkname)
            elif item.islnk():
                prefix = ARCHIVE_ROOT + "/"
                if not item.linkname.startswith(prefix):
                    raise ValueError(f"Invalid hard link target: {name}")
                linked = entries.get(Path(item.linkname.removeprefix(prefix)))
                if not linked or linked[0] != "file":
                    raise ValueError(f"Missing hard link target: {name}")
                entries[relative] = linked
            else:
                raise ValueError(f"Unsupported archive entry: {name}")
    return entries


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("transfer", type=Path, help="classroom ZIP, .tar.xz or extracted kit directory")
    args = parser.parse_args()
    source = args.source.resolve(strict=True)
    transfer_path = args.transfer.resolve(strict=True)
    if not source.is_dir() or source == transfer_path:
        parser.error("Provide a source kit directory and a separate transfer artifact.")

    original = manifest(source)
    if transfer_path.is_dir():
        transfer = manifest(transfer_path)
    elif transfer_path.name.endswith(".tar.xz"):
        transfer = tar_manifest(transfer_path)
    else:
        transfer = zip_manifest(transfer_path)
    if INVENTORY in transfer:
        raise ValueError("The archive included the original Arduino inventory.")
    original.pop(INVENTORY, None)
    differences = sorted(original.keys() ^ transfer.keys())
    if differences:
        raise ValueError(f"File lists differ: {', '.join(map(str, differences[:10]))}")
    for path, entry in original.items():
        if transfer[path] != entry:
            raise ValueError(f"File contents, permissions, or symlink target differ: {path}")

    print(f"Verified {sum(entry[0] == 'file' for entry in transfer.values())} regular files and modes")
    print(f"Verified {sum(entry[0] == 'symlink' for entry in transfer.values())} internal relative symlinks")
    print("Arduino inventory excluded")


if __name__ == "__main__":
    main()
