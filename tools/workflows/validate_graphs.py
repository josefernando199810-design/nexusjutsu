#!/usr/bin/env python3
"""Valida grafos en formato API contra un ComfyUI real (POST /prompt) y escribe un informe JSON por grafo.

Antes de enviar cada grafo crea archivos de modelo VACÍOS con los nombres que referencia, porque la validación de
ComfyUI exige que el nombre esté en la lista de la carpeta. Para saber en qué carpeta va cada nombre no usa una tabla
fija: coloca un archivo "sonda" en cada carpeta de modelos y vuelve a leer /object_info; las listas desplegables que
contienen una sonda indican la carpeta que lee ese nodo.

Éxito = respuesta 200 sin node_errors. Después de enviarlo, la ejecución fallará al cargar el modelo vacío (esperado):
se interrumpe y se vacía la cola.

Uso: validate_graphs.py --base-url URL --comfy-dir DIR --new DIR_O_ARCHIVO... --legacy DIR_O_ARCHIVO... --report-dir DIR
Código de salida: 1 si algún grafo nuevo no valida, o si un heredado falla teniendo todos sus nodos disponibles.
Un heredado al que le faltan nodos personalizados solo se informa.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any

# PNG de 1x1 píxel para las entradas de imagen.
PNG_1X1 = bytes.fromhex("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0000003010100c9fe92ef0000000049454e44ae426082")
INPUT_PROBES = {"__probe__input_image.png": PNG_1X1, "__probe__input_video.mp4": b"", "__probe__input_audio.mp3": b""}
MODEL_EXTENSION = ".safetensors"


def http(method: str, url: str, body: Any = None, timeout: float = 60) -> tuple[int, Any]:
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read()
            return response.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as error:
        raw = error.read()
        try:
            return error.code, json.loads(raw)
        except ValueError:
            return error.code, {"raw": raw.decode("utf-8", "replace")}


# ---------- Análisis del grafo ----------
def is_link(value: Any) -> bool:
    return isinstance(value, list) and len(value) == 2 and isinstance(value[0], str) and isinstance(value[1], int)


def combo_options(spec: Any) -> list | None:
    """Lista de opciones si la entrada es un desplegable; None si no lo es."""
    if not isinstance(spec, list) or not spec:
        return None
    if isinstance(spec[0], list):
        return spec[0]
    if spec[0] == "COMBO":
        config = spec[1] if len(spec) > 1 and isinstance(spec[1], dict) else {}
        return list(config.get("options") or [])
    return None


def input_spec(object_info: dict, class_type: str, name: str) -> Any:
    section = (object_info.get(class_type) or {}).get("input") or {}
    for group in ("required", "optional"):
        if name in (section.get(group) or {}):
            return section[group][name]
    return None


def missing_nodes(graph: dict, object_info: dict) -> list[dict]:
    seen: dict[str, list[str]] = {}
    for node_id, node in graph.items():
        if isinstance(node, dict) and node.get("class_type") not in object_info:
            seen.setdefault(str(node.get("class_type")), []).append(str(node_id))
    return [{"class_type": kind, "nodes": ids} for kind, ids in sorted(seen.items())]


def unlisted_values(graph: dict, object_info: dict) -> list[tuple[str, str, str, str]]:
    """(id, clase, entrada, valor) de cada desplegable cuyo valor no está en la lista actual de ComfyUI."""
    result = []
    for node_id, node in graph.items():
        kind = node.get("class_type")
        for name, value in (node.get("inputs") or {}).items():
            if not isinstance(value, str):
                continue
            options = combo_options(input_spec(object_info, kind, name))
            if options is not None and value not in options:
                result.append((str(node_id), kind, name, value))
    return result


# ---------- Archivos de modelo vacíos ----------
def safe_join(folder: Path, relative: str) -> Path | None:
    candidate = (folder / relative.replace("\\", "/")).resolve()
    return candidate if candidate.is_relative_to(folder.resolve()) and relative.strip() else None


def place_probes(base_url: str, comfy_dir: Path) -> dict[str, Path]:
    """Crea una sonda en cada carpeta de modelos y en input/. Devuelve nombre de sonda -> carpeta."""
    status, folders = http("GET", f"{base_url}/models")
    if status != 200 or not isinstance(folders, list):
        raise SystemExit(f"GET /models falló ({status}); no se pueden colocar las sondas")
    probes: dict[str, Path] = {}
    for folder in folders:
        directory = comfy_dir / "models" / str(folder)
        if not directory.parent.exists():
            continue
        directory.mkdir(parents=True, exist_ok=True)
        name = f"__probe__{folder}{MODEL_EXTENSION}"
        (directory / name).write_bytes(b"")
        probes[name] = directory
    inputs = comfy_dir / "input"
    inputs.mkdir(parents=True, exist_ok=True)
    for name, content in INPUT_PROBES.items():
        (inputs / name).write_bytes(content)
        probes[name] = inputs
    return probes


def folders_for(object_info: dict, class_type: str, name: str, probes: dict[str, Path]) -> list[Path]:
    options = combo_options(input_spec(object_info, class_type, name)) or []
    return [directory for probe, directory in probes.items() if probe in options]


def create_placeholder(directory: Path, relative: str) -> Path | None:
    target = safe_join(directory, relative)
    if target is None:
        return None
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        target.write_bytes(PNG_1X1 if target.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"} else b"")
    return target


def prepare_files(graph: dict, probed_info: dict, probes: dict[str, Path]) -> tuple[list[str], list[dict]]:
    created: list[str] = []
    unresolved: list[dict] = []
    for node_id, kind, name, value in unlisted_values(graph, probed_info):
        folders = folders_for(probed_info, kind, name, probes)
        if not folders:
            continue  # no es un archivo: es un valor de verdad no válido y lo dirá ComfyUI
        target = create_placeholder(folders[0], value)
        if target is None:
            unresolved.append({"node": node_id, "class_type": kind, "input": name, "value": value, "reason": "ruta no segura"})
        else:
            created.append(str(target))
    return created, unresolved


# ---------- Respuesta de /prompt ----------
def parse_prompt_response(status: int, body: Any) -> dict:
    result: dict[str, Any] = {"http_status": status, "invalid_inputs": [], "error": None}
    body = body if isinstance(body, dict) else {}
    error = body.get("error")
    if isinstance(error, dict):
        result["error"] = {"type": error.get("type"), "message": error.get("message"), "details": error.get("details")}
    elif error:
        result["error"] = {"type": None, "message": str(error), "details": None}
    for node_id, info in (body.get("node_errors") or {}).items():
        for item in info.get("errors", []):
            extra = item.get("extra_info") or {}
            result["invalid_inputs"].append({
                "node": str(node_id), "class_type": info.get("class_type"), "type": item.get("type"), "message": item.get("message"),
                "details": item.get("details"), "input": extra.get("input_name"), "received": extra.get("received_value"),
            })
    result["ok"] = status == 200 and not body.get("node_errors") and result["error"] is None
    return result


def clear_queue(base_url: str, timeout: float = 30) -> None:
    http("POST", f"{base_url}/interrupt", {})
    http("POST", f"{base_url}/queue", {"clear": True})
    deadline = time.time() + timeout
    while time.time() < deadline:
        status, queue = http("GET", f"{base_url}/queue")
        if status == 200 and isinstance(queue, dict) and not queue.get("queue_running") and not queue.get("queue_pending"):
            return
        http("POST", f"{base_url}/interrupt", {})
        time.sleep(0.5)


def validate_graph(base_url: str, graph: dict, object_info: dict, probes: dict[str, Path], client_id: str) -> dict:
    report: dict[str, Any] = {"missing_nodes": missing_nodes(graph, object_info), "created_files": [], "unresolved_files": [], "invalid_inputs": [], "error": None, "http_status": None, "ok": False}
    if report["missing_nodes"]:
        report["error"] = {"type": "missing_node_type", "message": "Faltan nodos en ComfyUI: " + ", ".join(m["class_type"] for m in report["missing_nodes"]), "details": None}
        return report
    status, probed = http("GET", f"{base_url}/object_info")
    created, unresolved = prepare_files(graph, probed if status == 200 else object_info, probes)
    report["created_files"], report["unresolved_files"] = created, unresolved
    status, body = http("POST", f"{base_url}/prompt", {"prompt": graph, "client_id": client_id})
    report.update(parse_prompt_response(status, body))
    if status == 200:
        clear_queue(base_url)
    return report


# ---------- Línea de órdenes ----------
def graph_files(paths: list[Path]) -> list[Path]:
    files: list[Path] = []
    for path in paths:
        files.extend(sorted(path.glob("*.api.json")) if path.is_dir() else [path])
    return files


def summary(rows: list[dict]) -> str:
    lines = ["| Grafo | Tipo | Resultado | Nodos que faltan | Entradas inválidas |", "|---|---|---|---|---|"]
    for row in rows:
        result = "válido" if row["ok"] else ("informativo (faltan nodos)" if row["informative"] else "FALLA")
        missing = ", ".join(m["class_type"] for m in row["report"]["missing_nodes"]) or "—"
        invalid = "; ".join(f"{i['node']}.{i['input'] or '?'}: {i['message']}" for i in row["report"]["invalid_inputs"][:5]) or (row["report"]["error"] or {}).get("message") or "—"
        lines.append(f"| {row['name']} | {row['kind']} | {result} | {missing} | {invalid} |")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base-url", default="http://127.0.0.1:8188")
    parser.add_argument("--comfy-dir", required=True, type=Path)
    parser.add_argument("--new", nargs="*", default=[], type=Path)
    parser.add_argument("--legacy", nargs="*", default=[], type=Path)
    parser.add_argument("--report-dir", required=True, type=Path)
    args = parser.parse_args(argv)
    base_url = args.base_url.rstrip("/")

    status, object_info = http("GET", f"{base_url}/object_info", timeout=120)
    if status != 200:
        print(f"GET /object_info falló ({status})", file=sys.stderr)
        return 2
    probes = place_probes(base_url, args.comfy_dir)
    args.report_dir.mkdir(parents=True, exist_ok=True)
    client_id = str(uuid.uuid4())
    rows: list[dict] = []
    failed = False
    for kind, paths in (("nuevo", args.new), ("heredado", args.legacy)):
        for file in graph_files(paths):
            graph = json.loads(file.read_text(encoding="utf-8"))
            report = validate_graph(base_url, graph, object_info, probes, client_id)
            has_missing = bool(report["missing_nodes"])
            ok = report["ok"]
            informative = kind == "heredado" and has_missing  # falta un nodo personalizado: solo se informa
            if not ok and not informative:
                failed = True
            rows.append({"name": file.name.removesuffix(".api.json"), "kind": kind, "ok": ok, "informative": informative, "report": report})
            (args.report_dir / f"{kind}-{file.name.removesuffix('.api.json')}.json").write_text(json.dumps({"graph": str(file), "kind": kind, **report}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(f"[{kind}] {file.name}: {'OK' if ok else ('INFO' if informative else 'FALLA')}")
    text = summary(rows)
    (args.report_dir / "summary.md").write_text(text, encoding="utf-8")
    print(text)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
