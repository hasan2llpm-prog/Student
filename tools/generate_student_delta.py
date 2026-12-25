#!/usr/bin/env python3
"""Generate an SDP1 binary delta from two *signed* APKs; output is exactly the target APK.
Reuse matching ZIP payloads; copy the remaining target bytes verbatim (including signing block).
No unzip/repack/signing, no executable patch code, bounded streaming I/O.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import struct
import tempfile
import zipfile

MAGIC = b"SDP1"
BUFFER = 256 * 1024
MAX_APK = 512 * 1024 * 1024
HEADER = struct.Struct(">4s32s32sQ")
COPY = struct.Struct(">BQQ")
LITERAL = struct.Struct(">BQ")


def digest(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").digest()


def transfer(src, dst, length, hasher=None):
    if length < 0:
        raise ValueError("negative range")
    while length:
        block = src.read(min(BUFFER, length))
        if not block:
            raise ValueError("unexpected EOF")
        if dst is not None:
            dst.write(block)
        if hasher is not None:
            hasher.update(block)
        length -= len(block)


def payloads(path):
    """Locate exact compressed ZIP data, not decompressed or reserialized bytes."""
    size = path.stat().st_size
    with zipfile.ZipFile(path) as z, path.open("rb") as f:
        ranges = []
        for entry in z.infolist():
            if entry.compress_size < 32 or entry.flag_bits & 1:
                continue
            f.seek(entry.header_offset)
            header = f.read(30)
            if len(header) != 30 or header[:4] != b"PK\x03\x04":
                raise ValueError("invalid local ZIP header")
            name_len, extra_len = struct.unpack_from("<HH", header, 26)
            offset = entry.header_offset + 30 + name_len + extra_len
            length = entry.compress_size
            if offset < 0 or offset + length > size:
                raise ValueError("out of range ZIP entry")
            f.seek(offset)
            h = hashlib.sha256()
            transfer(f, None, length, h)
            ranges.append((offset, length, h.digest()))
        return sorted(ranges)


def apply_delta(base, patch, output):
    """Independent decoder used in CI to prove the exact target can be reconstructed."""
    base_size = base.stat().st_size
    with patch.open("rb") as p, base.open("rb") as old, output.open("wb") as out:
        magic, base_hash, target_hash, target_size = HEADER.unpack(p.read(HEADER.size))
        if magic != MAGIC or digest(base) != base_hash or not 0 < target_size <= MAX_APK:
            raise ValueError("wrong delta base/header")
        remaining = target_size
        while remaining:
            kind = p.read(1)
            if kind == b"\x01":
                offset, length = struct.unpack(">QQ", p.read(16))
                if offset + length > base_size:
                    raise ValueError("copy out of range")
                source = old
                source.seek(offset)
            elif kind == b"\x02":
                length, = struct.unpack(">Q", p.read(8))
                source = p
            else:
                raise ValueError("invalid operation")
            if not 0 < length <= remaining:
                raise ValueError("invalid operation length")
            transfer(source, out, length)
            remaining -= length
        if p.read(1):
            raise ValueError("trailing delta bytes")
    if digest(output) != target_hash:
        raise ValueError("reconstructed APK does not match signed target")


def generate(base, target, base_code, target_code, output_dir):
    if not 0 < base_code < target_code or target_code > 1_000_000:
        raise ValueError("invalid version codes")
    if not 0 < base.stat().st_size <= MAX_APK or not 0 < target.stat().st_size <= MAX_APK:
        raise ValueError("APK exceeds supported size")
    output_dir.mkdir(parents=True, exist_ok=True)
    stem = target.stem + "-from-" + str(base_code)
    patch = output_dir / (stem + ".sdp")
    metadata = output_dir / (stem + ".json")
    if patch.exists() or metadata.exists():
        raise FileExistsError("refusing to overwrite delta assets")
    base_hash, target_hash = digest(base), digest(target)
    offsets = {(size, h): off for off, size, h in payloads(base)}
    with target.open("rb") as new, patch.open("xb") as out:
        out.write(HEADER.pack(MAGIC, base_hash, target_hash, target.stat().st_size))
        cursor = 0
        for offset, length, h in payloads(target):
            old_offset = offsets.get((length, h))
            if old_offset is None or offset < cursor:
                continue
            if offset > cursor:
                out.write(LITERAL.pack(2, offset - cursor))
                new.seek(cursor)
                transfer(new, out, offset - cursor)
            out.write(COPY.pack(1, old_offset, length))
            cursor = offset + length
        if cursor < target.stat().st_size:
            length = target.stat().st_size - cursor
            out.write(LITERAL.pack(2, length))
            new.seek(cursor)
            transfer(new, out, length)
    # Skip a delta that cannot save at least 20% of the download.
    if patch.stat().st_size * 5 > target.stat().st_size * 4:
        patch.unlink()
        return None
    with tempfile.TemporaryDirectory() as tmp:
        rebuilt = Path(tmp) / "verified.apk"
        apply_delta(base, patch, rebuilt)
        if digest(rebuilt) != target_hash:
            raise ValueError("target verification failed")
    metadata.write_text(json.dumps({
        "format": 1, "base_version": base_code, "target_version": target_code,
        "base_sha256": base_hash.hex(), "target_sha256": target_hash.hex(),
        "patch_sha256": digest(patch).hex(), "base_size": base.stat().st_size,
        "target_size": target.stat().st_size, "patch_size": patch.stat().st_size,
    }, indent=2) + "\n", encoding="utf-8")
    return patch, metadata


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True, type=Path)
    parser.add_argument("--target", required=True, type=Path)
    parser.add_argument("--base-code", required=True, type=int)
    parser.add_argument("--target-code", required=True, type=int)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    result = generate(args.base, args.target, args.base_code, args.target_code, args.out)
    print("No worthwhile delta; keep full APK." if result is None else "Verified: " + ", ".join(map(str, result)))
