#!/usr/bin/env python3
"""Convierte plantillas de ComfyUI en formato de interfaz (nodes/links/widgets_values) al formato API.

Usa el /object_info de un ComfyUI real para saber el orden de los widgets (el formato de interfaz solo guarda una
lista posicional) y aplana los subgrafos ("definitions.subgraphs") como hace el frontend: los nodos internos reciben
el id "<id del subgrafo>:<id interno>". Elimina Note/MarkdownNote, resuelve Reroute y PrimitiveNode, quita los nodos
silenciados (mode 2) y atraviesa los omitidos (mode 4, "bypass").

Uso:
  ui_to_api.py --object-info object_info.json --templates-dir DIR --list templates.txt --out-dir workflows/tools
  ui_to_api.py --object-info object_info.json plantilla.json -o plantilla.api.json

Todo lo dudoso se anota como advertencia (no detiene la conversión): el informe sirve para que la validación contra
un ComfyUI real (POST /prompt) señale lo que haya que corregir.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

# ImageCompare es solo una vista previa de interfaz (su widget compare_view no existe en la API) y no tiene salidas.
UI_ONLY = {"Note", "MarkdownNote", "Reroute", "PrimitiveNode", "Label (rgthree)", "Fast Groups Muter (rgthree)", "ImageCompare"}
SIMPLE_WIDGETS = {"INT", "FLOAT", "STRING", "BOOLEAN"}
SUBGRAPH_INPUT = -10
SUBGRAPH_OUTPUT = -20
SEED_NAMES = {"seed", "noise_seed"}
# Valores de widget que son solo interfaz en nodos con widgets_values en forma de diccionario (p. ej. VHS).
DICT_WIDGET_SKIP = {"videopreview", "preview"}
UPLOAD_BUTTONS = ("image", "video", "audio")


class Link:
    __slots__ = ("id", "origin_id", "origin_slot", "target_id", "target_slot")

    def __init__(self, id, origin_id, origin_slot, target_id, target_slot):
        self.id, self.origin_id, self.origin_slot, self.target_id, self.target_slot = id, origin_id, origin_slot, target_id, target_slot


def normalize_links(raw: list[Any] | None) -> dict[int, Link]:
    links: dict[int, Link] = {}
    for item in raw or []:
        if isinstance(item, dict):
            link = Link(item["id"], item["origin_id"], item["origin_slot"], item["target_id"], item["target_slot"])
        else:
            link = Link(item[0], item[1], item[2], item[3], item[4])
        links[link.id] = link
    return links


class Context:
    """Un grafo (el principal o el interior de un subgrafo) con su prefijo de ids y su instancia padre."""

    def __init__(self, nodes: list[dict], links: list[Any] | None, prefix: str = "", subgraph: dict | None = None,
                 parent: tuple["Context", dict] | None = None):
        self.nodes = {n["id"]: n for n in nodes}
        self.links = normalize_links(links)
        self.prefix = prefix
        self.subgraph = subgraph
        self.parent = parent


def node_inputs(node: dict) -> list[dict]:
    return node.get("inputs") or []


# ---------- object_info ----------
def spec_kind(spec: Any) -> str:
    """'widget', 'dynamic' o 'socket' para una entrada de object_info."""
    if not isinstance(spec, list) or not spec:
        return "socket"
    kind, config = spec[0], (spec[1] if len(spec) > 1 and isinstance(spec[1], dict) else {})
    if config.get("forceInput"):
        return "socket"
    if isinstance(kind, list) or kind == "COMBO" or kind in SIMPLE_WIDGETS:
        return "widget"
    if kind == "COMFY_DYNAMICCOMBO_V3":
        return "dynamic"
    return "socket"


def ordered_inputs(section: dict) -> list[tuple[str, Any]]:
    """Entradas (nombre, especificación) en el orden de definición: required y luego optional."""
    order = section.get("input_order") or {}
    inputs = section.get("input") or {}
    result: list[tuple[str, Any]] = []
    for group in ("required", "optional"):
        group_inputs = inputs.get(group) or {}
        names = order.get(group) or list(group_inputs)
        names = [n for n in names if n in group_inputs] + [n for n in group_inputs if n not in names]
        result.extend((n, group_inputs[n]) for n in names)
    return result


def has_control(name: str, spec: Any) -> bool:
    kind = spec[0] if isinstance(spec, list) and spec else None
    config = spec[1] if isinstance(spec, list) and len(spec) > 1 and isinstance(spec[1], dict) else {}
    if "control_after_generate" in config:
        return bool(config["control_after_generate"])
    return kind == "INT" and name in SEED_NAMES


def option_section(option: dict) -> dict:
    inner = option.get("inputs")
    if isinstance(inner, dict) and ("required" in inner or "optional" in inner):
        return {"input": inner, "input_order": option.get("input_order") or {}}
    return {"input": {"required": inner or {}}, "input_order": {}}


class WidgetReader:
    def __init__(self, values: list[Any], node_label: str, warnings: list[str]):
        self.values = values
        self.index = 0
        self.label = node_label
        self.warnings = warnings

    def take(self, name: str) -> tuple[bool, Any]:
        if self.index >= len(self.values):
            self.warnings.append(f"{self.label}: faltan valores de widgets (sin valor para '{name}')")
            return False, None
        value = self.values[self.index]
        self.index += 1
        return True, value

    def read_section(self, section: dict, prefix: str, out: dict[str, Any]) -> None:
        for name, spec in ordered_inputs(section):
            kind = spec_kind(spec)
            if kind == "socket":
                continue
            ok, value = self.take(name)
            if not ok:
                return
            out[prefix + name] = value
            if kind == "dynamic":
                options = (spec[1] or {}).get("options") or []
                chosen = next((o for o in options if str(o.get("key")) == str(value)), None)
                if chosen is None:
                    self.warnings.append(f"{self.label}: la opción '{value}' de '{name}' no existe en object_info")
                else:
                    self.read_section(option_section(chosen), f"{prefix}{name}.", out)
            if kind == "widget" and has_control(name, spec):
                self.index += 1  # el valor de control_after_generate ("fixed", "randomize"...) no va a la API


def parse_widgets(node: dict, info: dict | None, label: str, warnings: list[str]) -> dict[str, Any]:
    values = node.get("widgets_values")
    if values is None:
        return {}
    if isinstance(values, dict):
        return {k: v for k, v in values.items() if k not in DICT_WIDGET_SKIP}
    out: dict[str, Any] = {}
    if info is None:
        # Sin object_info: lo único fiable son las entradas de la interfaz marcadas como widget.
        names = [i.get("widget", {}).get("name") for i in node_inputs(node) if i.get("widget")]
        for name, value in zip(names, values):
            out[name] = value
        return out
    reader = WidgetReader(list(values), label, warnings)
    reader.read_section(info, "", out)
    # Tras los widgets reales solo deben quedar los botones de subida ("image", "video", "audio") o valores nulos.
    sobrantes = [v for v in values[reader.index:] if v is not None and v not in UPLOAD_BUTTONS]
    if sobrantes:
        warnings.append(f"{label}: sobran {len(sobrantes)} valores de widgets sin asignar ({sobrantes[:3]!r}); el orden de widgets puede ser incorrecto")
    return out


# ---------- Resolución de enlaces (atravesando Reroute, Primitive, bypass y subgrafos) ----------
Ref = tuple  # ("ref", id_api, slot) | ("const", valor)


class Converter:
    def __init__(self, workflow: dict, object_info: dict):
        self.object_info = object_info
        self.warnings: list[str] = []
        self.api: dict[str, dict] = {}
        self.subgraphs = {s["id"]: s for s in (workflow.get("definitions") or {}).get("subgraphs", [])}
        self.root = Context(workflow.get("nodes", []), workflow.get("links"))

    # --- subgrafos ---
    def widget_inputs_of(self, sg: dict, links: dict[int, Link], nodes: dict[int, dict]) -> list[int]:
        """Índices de las entradas del subgrafo que alimentan un widget interno (los valores del nodo instancia
        llevan, en este orden, un valor por cada una)."""
        result: list[int] = []
        for index in range(len(sg.get("inputs", []))):
            for link in links.values():
                if link.origin_id == SUBGRAPH_INPUT and link.origin_slot == index:
                    target = nodes.get(link.target_id)
                    inputs = node_inputs(target) if target else []
                    if link.target_slot < len(inputs) and inputs[link.target_slot].get("widget"):
                        result.append(index)
                        break
        return result

    def instance_widget_value(self, parent: Context, instance: dict, sg: dict, slot: int) -> Ref | None:
        sub_links = normalize_links(sg.get("links"))
        sub_nodes = {n["id"]: n for n in sg.get("nodes", [])}
        widget_slots = self.widget_inputs_of(sg, sub_links, sub_nodes)
        if slot not in widget_slots:
            return None
        values = instance.get("widgets_values")
        position = widget_slots.index(slot)
        # Con widgets_values vacío el subgrafo conserva los valores en sus nodos internos: no hay nada que sobrescribir.
        if isinstance(values, list) and values:
            if len(values) != len(widget_slots):
                self.warnings.append(f"subgrafo {parent.prefix}{instance['id']}: {len(values)} valores para {len(widget_slots)} widgets promovidos")
            if position < len(values):
                return ("const", values[position])
        return None

    def resolve_subgraph_input(self, ctx: Context, slot: int) -> Ref | None:
        if ctx.parent is None or ctx.subgraph is None:
            return None
        parent, instance = ctx.parent
        definition = ctx.subgraph["inputs"][slot]
        for index, item in enumerate(node_inputs(instance)):
            if item.get("name") == definition.get("name"):
                if item.get("link") is not None:
                    link = parent.links.get(item["link"])
                    return self.resolve_output(parent, link.origin_id, link.origin_slot) if link else None
                break
        value = self.instance_widget_value(parent, instance, ctx.subgraph, slot)
        return value if value is not None else self.inner_widget_value(ctx, slot)

    def inner_widget_value(self, ctx: Context, slot: int) -> Ref | None:
        """Entrada de subgrafo promovida sin valor en la instancia: su valor vive en el widget del nodo interno al que
        también alimenta (proxyWidgets). Se usa ese valor para el resto de destinos de la misma entrada (p. ej. un
        ComfyMathExpression que recibe `length` del mismo subgrafo)."""
        for link in ctx.links.values():
            if link.origin_id != SUBGRAPH_INPUT or link.origin_slot != slot:
                continue
            target = ctx.nodes.get(link.target_id)
            inputs = node_inputs(target) if target else []
            if link.target_slot >= len(inputs) or not inputs[link.target_slot].get("widget"):
                continue
            name = inputs[link.target_slot]["widget"].get("name")
            values = parse_widgets(target, self.object_info.get(target["type"]), f"{ctx.prefix}{target['id']}", [])
            if name in values:
                return ("const", values[name])
        return None

    def subgraph_context(self, ctx: Context, node: dict) -> Context:
        sg = self.subgraphs[node["type"]]
        return Context(sg.get("nodes", []), sg.get("links"), f"{ctx.prefix}{node['id']}:", sg, (ctx, node))

    # --- resolución general ---
    def resolve_input(self, ctx: Context, node: dict, index: int) -> Ref | None:
        inputs = node_inputs(node)
        if index >= len(inputs) or inputs[index].get("link") is None:
            return None
        link = ctx.links.get(inputs[index]["link"])
        return self.resolve_output(ctx, link.origin_id, link.origin_slot) if link else None

    def resolve_output(self, ctx: Context, node_id: int, slot: int) -> Ref | None:
        if node_id == SUBGRAPH_INPUT:
            return self.resolve_subgraph_input(ctx, slot)
        node = ctx.nodes.get(node_id)
        if node is None:
            return None
        mode = node.get("mode", 0)
        kind = node["type"]
        if mode == 2:
            return None
        if mode == 4:
            return self.resolve_bypass(ctx, node, slot)
        if kind == "Reroute":
            return self.resolve_input(ctx, node, 0)
        if kind == "PrimitiveNode":
            values = node.get("widgets_values") or []
            return ("const", values[0]) if values else None
        if kind in UI_ONLY:
            return None
        if kind in self.subgraphs:
            sub = self.subgraph_context(ctx, node)
            for link in sub.links.values():
                if link.target_id == SUBGRAPH_OUTPUT and link.target_slot == slot:
                    return self.resolve_output(sub, link.origin_id, link.origin_slot)
            return None
        return ("ref", f"{ctx.prefix}{node_id}", slot)

    def resolve_bypass(self, ctx: Context, node: dict, slot: int) -> Ref | None:
        outputs = node.get("outputs") or []
        wanted = outputs[slot].get("type") if slot < len(outputs) else None
        inputs = node_inputs(node)
        if wanted is None:
            return None
        if slot < len(inputs) and inputs[slot].get("type") == wanted:
            return self.resolve_input(ctx, node, slot)
        for index, item in enumerate(inputs):
            if item.get("type") == wanted:
                return self.resolve_input(ctx, node, index)
        return None

    # --- emisión ---
    def emit(self, ctx: Context) -> None:
        for node_id, node in ctx.nodes.items():
            kind = node["type"]
            mode = node.get("mode", 0)
            if mode in (2, 4) or kind in UI_ONLY:
                continue
            if kind in self.subgraphs:
                self.emit(self.subgraph_context(ctx, node))
                continue
            label = f"{ctx.prefix}{node_id} ({kind})"
            info = self.object_info.get(kind)
            if info is None:
                self.warnings.append(f"{label}: el nodo no existe en object_info (falta un nodo personalizado o la versión de ComfyUI es antigua)")
            inputs = parse_widgets(node, info, label, self.warnings)
            for index, item in enumerate(node_inputs(node)):
                if item.get("link") is None:
                    continue
                resolved = self.resolve_input(ctx, node, index)
                if resolved is None:
                    continue
                inputs[item["name"]] = [resolved[1], resolved[2]] if resolved[0] == "ref" else resolved[1]
            entry: dict[str, Any] = {"class_type": kind, "inputs": inputs}
            title = node.get("title")
            entry["_meta"] = {"title": title or kind}
            self.api[f"{ctx.prefix}{node_id}"] = entry

    def run(self) -> dict[str, dict]:
        self.emit(self.root)
        # Referencias a nodos que no se emitieron (silenciados, etc.): se quitan para no inventar errores confusos.
        for node_id, entry in self.api.items():
            for name, value in list(entry["inputs"].items()):
                if isinstance(value, list) and len(value) == 2 and isinstance(value[0], str) and isinstance(value[1], int) and value[0] not in self.api:
                    self.warnings.append(f"{node_id}: la entrada '{name}' apunta al nodo {value[0]}, que no existe en el grafo convertido")
                    del entry["inputs"][name]
        self.warnings = list(dict.fromkeys(self.warnings))
        return self.api


def convert(workflow: dict, object_info: dict) -> tuple[dict[str, dict], list[str]]:
    if "nodes" not in workflow:  # ya está en formato API
        return workflow, []
    converter = Converter(workflow, object_info)
    return converter.run(), converter.warnings


# ---------- Línea de órdenes ----------
def read_list(path: Path) -> list[str]:
    names = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line:
            names.append(line)
    return names


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--object-info", required=True, type=Path)
    parser.add_argument("--templates-dir", type=Path, help="Carpeta con <nombre>.json para --list")
    parser.add_argument("--list", type=Path, help="Archivo con un nombre de plantilla por línea")
    parser.add_argument("--out-dir", type=Path)
    parser.add_argument("-o", "--output", type=Path, help="Salida cuando se convierte un solo archivo")
    parser.add_argument("--report", type=Path, help="Informe JSON con las advertencias por plantilla")
    parser.add_argument("files", nargs="*", type=Path)
    args = parser.parse_args(argv)

    object_info = json.loads(args.object_info.read_text(encoding="utf-8"))
    jobs: list[tuple[str, Path]] = [(f.stem, f) for f in args.files]
    if args.list:
        if not args.templates_dir:
            parser.error("--list necesita --templates-dir")
        jobs += [(name, args.templates_dir / f"{name}.json") for name in read_list(args.list)]

    report: dict[str, Any] = {}
    status = 0
    for name, source in jobs:
        if not source.exists():
            report[name] = {"error": f"No existe {source}"}
            print(f"ERROR {name}: no existe {source}", file=sys.stderr)
            status = 1
            continue
        api, warnings = convert(json.loads(source.read_text(encoding="utf-8")), object_info)
        target = args.output if args.output and len(jobs) == 1 else (args.out_dir or Path(".")) / f"{name}.api.json"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(api, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        report[name] = {"nodes": len(api), "warnings": warnings}
        print(f"{name}: {len(api)} nodos, {len(warnings)} advertencias -> {target}")
        for warning in warnings:
            print(f"  ! {warning}")
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return status


if __name__ == "__main__":
    raise SystemExit(main())
