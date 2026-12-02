#!/usr/bin/env python3
"""Instala en ComfyUI/custom_nodes los nodos personalizados de lib/engine/nodes.ts (vía print_engine_config.ts).

- Con commit completo fijado: git fetch de ese SHA exacto (nunca una rama).
- Sin commit fijado: se omite, salvo con --include-unpinned (entonces se toma la cabecera del repositorio y se anota el
  SHA resuelto en el informe, para poder fijarlo después). Los nodos no fijados son solo para informar: no son de confianza.
- Los requirements.txt se instalan con una restricción que congela torch, para no reemplazar la versión de CPU.

Escribe un informe JSON (--report) con lo instalado, lo omitido y los SHA resueltos.
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


def run(*command: str, cwd: Path | None = None, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(command, cwd=cwd, check=check, text=True, capture_output=True)


def fetch(repo: str, commit: str | None, target: Path) -> str:
    url = f"https://github.com/{repo}.git"
    target.mkdir(parents=True, exist_ok=True)
    if commit:
        run("git", "init", "-q", cwd=target)
        run("git", "remote", "add", "origin", url, cwd=target)
        run("git", "fetch", "-q", "--depth", "1", "origin", commit, cwd=target)
        run("git", "checkout", "-q", "FETCH_HEAD", cwd=target)
    else:
        run("git", "clone", "-q", "--depth", "1", url, str(target))
    return run("git", "rev-parse", "HEAD", cwd=target).stdout.strip()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--custom-nodes", required=True, type=Path)
    parser.add_argument("--report", required=True, type=Path)
    parser.add_argument("--include-unpinned", action="store_true")
    parser.add_argument("--skip-legacy", action="store_true", help="No instala los nodos 'legacy' (región sin H3)")
    parser.add_argument("--constraints", type=Path, help="Archivo de restricciones de pip (torch congelado)")
    args = parser.parse_args(argv)

    config = json.loads(args.config.read_text(encoding="utf-8"))
    args.custom_nodes.mkdir(parents=True, exist_ok=True)
    report: list[dict] = []
    failed = False
    for node in config["nodes"]:
        entry = {"id": node["id"], "repo": node["repo"], "pinned": node["pinned"], "tier": node["tier"], "status": None, "resolved_commit": None, "detail": None}
        report.append(entry)
        if node["tier"] == "legacy" and args.skip_legacy:
            entry["status"], entry["detail"] = "omitido", "región sin H3"
            continue
        if not node["pinned"] and not args.include_unpinned:
            entry["status"], entry["detail"] = "omitido", "sin commit fijado (use --include-unpinned solo para informar)"
            continue
        destination = args.custom_nodes / node["id"]
        with tempfile.TemporaryDirectory() as tmp:
            try:
                checkout = Path(tmp) / "repo"
                entry["resolved_commit"] = fetch(node["repo"], node["commit"] if node["pinned"] else None, checkout)
                source = checkout / node["subdir"] if node["subdir"] else checkout
                if not source.is_dir():
                    raise RuntimeError(f"no existe la carpeta {node['subdir']}")
                shutil.rmtree(destination, ignore_errors=True)
                shutil.copytree(source, destination, ignore=shutil.ignore_patterns(".git"))
            except (subprocess.CalledProcessError, RuntimeError, OSError) as error:
                detail = (error.stderr or str(error)) if isinstance(error, subprocess.CalledProcessError) else str(error)
                entry["status"], entry["detail"] = "error", detail.strip()[-400:]
                failed = failed or node["pinned"]
                continue
        requirements = destination / "requirements.txt"
        if requirements.exists():
            command = [sys.executable, "-m", "pip", "install", "-q", "--disable-pip-version-check", "-r", str(requirements)]
            if args.constraints:
                command += ["-c", str(args.constraints)]
            result = subprocess.run(command, text=True, capture_output=True)
            if result.returncode != 0:
                entry["status"], entry["detail"] = "dependencias-fallaron", result.stderr.strip()[-400:]
                failed = failed or node["pinned"]
                continue
        entry["status"] = "instalado" if node["pinned"] else "instalado-sin-fijar"
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for entry in report:
        print(f"{entry['id']}: {entry['status']} {entry['resolved_commit'] or ''} {entry['detail'] or ''}".strip())
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
