#!/usr/bin/env python3
"""Download Termux's Android build of Node.js plus its shared-library
dependencies and lay them out for the APK.

Output:
  <out>/jniLibs/<abi>/libnode.so        the node executable (named .so so Android
                                       installs it into the executable native lib dir)
  <out>/runtime/lib/*                   shared libraries node needs (loaded via LD_LIBRARY_PATH)
"""
import io
import re
import os
import shutil
import sys
import tarfile
import urllib.request

MIRRORS = [
    "https://packages-cf.termux.dev/apt/termux-main",
    "https://packages.termux.dev/apt/termux-main",
    "https://grimler.se/termux/termux-main",
]
ARCH = os.environ.get("TERMUX_ARCH", "aarch64")
ABI = {"aarch64": "arm64-v8a", "x86_64": "x86_64"}[ARCH]
ROOT_PKG = os.environ.get("TERMUX_NODE_PKG", "nodejs-lts")
PREFIX = "data/data/com.termux/files/usr/"
# Packages we never want (pulled in only for tooling, not for running node).
SKIP = {"npm", "termux-tools", "termux-exec", "bash", "coreutils", "dash"}


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "st-mobile-build"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def fetch_any(path):
    last = None
    for m in MIRRORS:
        try:
            return fetch(f"{m}/{path}"), m
        except Exception as e:  # noqa: BLE001
            last = e
            print(f"  mirror failed {m}: {e}", file=sys.stderr)
    raise RuntimeError(f"all mirrors failed for {path}: {last}")


def parse_packages(text):
    pkgs = {}
    for block in text.split("\n\n"):
        fields, key = {}, None
        for line in block.splitlines():
            if line.startswith(" ") and key:
                fields[key] += "\n" + line.strip()
            elif ":" in line:
                key, _, val = line.partition(":")
                fields[key] = val.strip()
        if "Package" in fields:
            pkgs.setdefault(fields["Package"], fields)
    return pkgs


def dep_names(field):
    out = []
    for part in field.split(","):
        alt = part.split("|")[0].strip()
        name = alt.split("(")[0].strip()
        if name:
            out.append(name)
    return out


def extract_deb(data):
    """Return a TarFile for the data.tar.* member of a .deb (ar archive)."""
    assert data[:8] == b"!<arch>\n", "not an ar archive"
    pos = 8
    while pos < len(data):
        header = data[pos:pos + 60]
        name = header[:16].decode().strip().rstrip("/")
        size = int(header[48:58].decode().strip())
        body = data[pos + 60:pos + 60 + size]
        pos += 60 + size + (size % 2)
        if name.startswith("data.tar"):
            if name.endswith(".zst"):
                import zstandard  # type: ignore
                body = zstandard.ZstdDecompressor().stream_reader(io.BytesIO(body)).read()
                return tarfile.open(fileobj=io.BytesIO(body), mode="r:")
            return tarfile.open(fileobj=io.BytesIO(body), mode="r:*")
    raise RuntimeError("no data.tar in deb")


def main():
    out = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "build/termux")
    shutil.rmtree(out, ignore_errors=True)
    jni = os.path.join(out, "jniLibs", ABI)
    lib = os.path.join(out, "runtime", "lib")
    os.makedirs(jni)
    os.makedirs(lib)

    raw, mirror = fetch_any(f"dists/stable/main/binary-{ARCH}/Packages")
    pkgs = parse_packages(raw.decode())
    print(f"index from {mirror}: {len(pkgs)} packages")

    # llama-cpp provides llama-server for on-device models (CPU backend only).
    todo, seen = [ROOT_PKG, "llama-cpp", "ca-certificates"], set()
    while todo:
        name = todo.pop()
        if name in seen or name in SKIP:
            continue
        if name not in pkgs:
            print(f"  warning: dependency {name} not in index, skipping")
            continue
        seen.add(name)
        info = pkgs[name]
        for f in ("Depends", "Pre-Depends"):
            todo.extend(dep_names(info.get(f, "")))

    links = {}
    for name in sorted(seen):
        info = pkgs[name]
        print(f"downloading {name} {info.get('Version')}")
        deb, _ = fetch_any(info["Filename"])
        tf = extract_deb(deb)
        for m in tf.getmembers():
            p = m.name.lstrip("./")
            if not p.startswith(PREFIX):
                continue
            rel = p[len(PREFIX):]
            if name == ROOT_PKG and rel == "bin/node":
                with open(os.path.join(jni, "libnode.so"), "wb") as fh:
                    fh.write(tf.extractfile(m).read())
            elif name == "llama-cpp" and rel == "bin/llama-server" and m.isfile():
                # Executables ship as lib*.so so Android installs them where apps may run them.
                with open(os.path.join(jni, "libllamaserver.so"), "wb") as fh:
                    fh.write(tf.extractfile(m).read())
            elif name == "llama-cpp" and m.isfile() and re.match(r"lib/libggml-cpu[^/]*\.so$", rel):
                # ggml loads its CPU backend from the executable's own folder.
                data = tf.extractfile(m).read()
                with open(os.path.join(jni, os.path.basename(rel)), "wb") as fh:
                    fh.write(data)
                with open(os.path.join(lib, os.path.basename(rel)), "wb") as fh:
                    fh.write(data)
            elif rel == "etc/tls/cert.pem" and m.isfile():
                with open(os.path.join(out, "runtime", "cert.pem"), "wb") as fh:
                    fh.write(tf.extractfile(m).read())
            elif re.match(r"lib/libllama-(?!server|common)[a-z0-9-]+-impl\.so", rel):
                continue  # other llama.cpp tools (bench, quantize, cli…) aren't used
            elif re.match(r"lib/libggml-(vulkan|opencl)", rel):
                continue  # GPU backends: driver support on phones is patchy; CPU only.
            elif rel.startswith("lib/") and "/" not in rel[4:] and ".so" in rel:
                base = os.path.basename(rel)
                if m.issym():
                    links[base] = os.path.basename(m.linkname)
                elif m.isfile():
                    with open(os.path.join(lib, base), "wb") as fh:
                        fh.write(tf.extractfile(m).read())
    # Zip/assets cannot hold symlinks; the app recreates them from this manifest.
    with open(os.path.join(out, "runtime", "links.txt"), "w") as fh:
        for base, target in sorted(links.items()):
            fh.write(f"{base} {target}\n")
    if not os.path.exists(os.path.join(jni, "libnode.so")):
        raise SystemExit("node binary not found in package")
    if not os.path.exists(os.path.join(jni, "libllamaserver.so")):
        raise SystemExit("llama-server binary not found in package")
    print("jniLibs:", sorted(os.listdir(jni)))
    print("libs:", sorted(os.listdir(lib)))


if __name__ == "__main__":
    main()
