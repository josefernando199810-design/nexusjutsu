"""Pruebas de la conversión UI -> API con fixtures pequeños. Ejecutar: python3 -I -m unittest discover -s tools/workflows"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ui_to_api import convert, main  # noqa: E402

OBJECT_INFO = {
    "KSampler": {
        "input": {
            "required": {
                "model": ["MODEL", {}], "positive": ["CONDITIONING", {}], "negative": ["CONDITIONING", {}], "latent_image": ["LATENT", {}],
                "seed": ["INT", {"default": 0, "control_after_generate": True}], "steps": ["INT", {"default": 20}], "cfg": ["FLOAT", {"default": 8.0}],
                "sampler_name": [["euler", "uni_pc"], {}], "scheduler": [["simple", "normal"], {}], "denoise": ["FLOAT", {"default": 1.0}],
            }
        },
        "input_order": {"required": ["model", "positive", "negative", "latent_image", "seed", "steps", "cfg", "sampler_name", "scheduler", "denoise"]},
    },
    "CheckpointLoaderSimple": {"input": {"required": {"ckpt_name": [["a.safetensors", "b.safetensors"], {}]}}, "input_order": {"required": ["ckpt_name"]}},
    "CLIPTextEncode": {"input": {"required": {"text": ["STRING", {"multiline": True}], "clip": ["CLIP", {}]}}, "input_order": {"required": ["text", "clip"]}},
    "EmptyLatentImage": {"input": {"required": {"width": ["INT", {}], "height": ["INT", {}], "batch_size": ["INT", {}]}}, "input_order": {"required": ["width", "height", "batch_size"]}},
    "VAEDecode": {"input": {"required": {"samples": ["LATENT", {}], "vae": ["VAE", {}]}}, "input_order": {"required": ["samples", "vae"]}},
    "SaveImage": {"input": {"required": {"images": ["IMAGE", {}], "filename_prefix": ["STRING", {}]}}, "input_order": {"required": ["images", "filename_prefix"]}},
    "LoadImage": {"input": {"required": {"image": [["x.png"], {"image_upload": True}]}}, "input_order": {"required": ["image"]}},
    "ImageInvert": {"input": {"required": {"image": ["IMAGE", {}]}}, "input_order": {"required": ["image"]}},
    "PrimitiveInt": {"input": {"required": {"value": ["INT", {"control_after_generate": True}]}}, "input_order": {"required": ["value"]}},
    "ResizeImageMaskNode": {
        "input": {
            "required": {
                "input": ["IMAGE", {}],
                "resize_type": ["COMFY_DYNAMICCOMBO_V3", {"options": [
                    {"key": "scale dimensions", "inputs": {"required": {"width": ["INT", {}], "height": ["INT", {}], "crop": [["center", "disabled"], {}]}}},
                    {"key": "scale by", "inputs": {"required": {"scale": ["FLOAT", {}]}}},
                ]}],
                "scale_method": [["area", "lanczos"], {}],
            }
        },
        "input_order": {"required": ["input", "resize_type", "scale_method"]},
    },
}


def node(id, type, inputs=None, widgets=None, mode=0, outputs=None, **extra):
    return {"id": id, "type": type, "mode": mode, "inputs": inputs or [], "outputs": outputs or [], "widgets_values": widgets if widgets is not None else [], **extra}


def inp(name, type_, link=None, widget=False):
    item = {"name": name, "type": type_, "link": link}
    if widget:
        item["widget"] = {"name": name}
    return item


class ConversionTests(unittest.TestCase):
    def test_orden_de_widgets_semilla_y_enlaces(self):
        workflow = {
            "nodes": [
                node(1, "CheckpointLoaderSimple", widgets=["b.safetensors"], outputs=[{"type": "MODEL"}]),
                node(2, "CLIPTextEncode", [inp("clip", "CLIP", 10)], ["un gato"]),
                node(3, "KSampler", [inp("model", "MODEL", 11), inp("positive", "CONDITIONING", 12)], [123, "randomize", 25, 6.5, "uni_pc", "simple", 0.9]),
                node(4, "Note", widgets=["no va a la API"]),
                node(5, "MarkdownNote", widgets=["# tampoco"]),
            ],
            "links": [[10, 1, 1, 2, 0, "CLIP"], [11, 1, 0, 3, 0, "MODEL"], [12, 2, 0, 3, 1, "CONDITIONING"]],
        }
        api, warnings = convert(workflow, OBJECT_INFO)
        self.assertEqual(warnings, [])
        self.assertEqual(set(api), {"1", "2", "3"})
        self.assertEqual(api["3"]["inputs"], {"seed": 123, "steps": 25, "cfg": 6.5, "sampler_name": "uni_pc", "scheduler": "simple", "denoise": 0.9, "model": ["1", 0], "positive": ["2", 0]})
        self.assertEqual(api["3"]["class_type"], "KSampler")
        self.assertEqual(api["2"]["inputs"], {"text": "un gato", "clip": ["1", 1]})

    def test_load_image_ignora_el_boton_de_subida(self):
        api, warnings = convert({"nodes": [node(1, "LoadImage", widgets=["foto.png", "image"])], "links": []}, OBJECT_INFO)
        self.assertEqual(api["1"]["inputs"], {"image": "foto.png"})
        self.assertEqual(warnings, [])

    def test_reroute_primitive_y_nodos_mudos_u_omitidos(self):
        workflow = {
            "nodes": [
                node(1, "LoadImage", widgets=["a.png", "image"], outputs=[{"type": "IMAGE"}]),
                node(2, "Reroute", [inp("", "IMAGE", 1)], outputs=[{"type": "IMAGE"}]),
                node(3, "ImageInvert", [inp("image", "IMAGE", 2)], mode=4, outputs=[{"type": "IMAGE"}]),  # omitido: deja pasar la imagen
                node(4, "SaveImage", [inp("images", "IMAGE", 3)], ["salida"]),
                node(5, "PrimitiveNode", outputs=[{"type": "INT"}], widgets=[512, "fixed"]),
                node(6, "EmptyLatentImage", [inp("width", "INT", 5, widget=True)], [64, 64, 2]),
                node(7, "ImageInvert", [inp("image", "IMAGE", 2)], mode=2),  # silenciado: desaparece
            ],
            "links": [[1, 1, 0, 2, 0, "IMAGE"], [2, 2, 0, 3, 0, "IMAGE"], [3, 3, 0, 4, 0, "IMAGE"], [5, 5, 0, 6, 0, "INT"], [6, 2, 0, 7, 0, "IMAGE"]],
        }
        api, warnings = convert(workflow, OBJECT_INFO)
        self.assertEqual(warnings, [])
        self.assertEqual(set(api), {"1", "4", "6"})
        self.assertEqual(api["4"]["inputs"]["images"], ["1", 0], "Reroute y bypass se atraviesan")
        self.assertEqual(api["6"]["inputs"]["width"], 512, "PrimitiveNode se sustituye por su valor")
        self.assertEqual((api["6"]["inputs"]["height"], api["6"]["inputs"]["batch_size"]), (64, 2))

    def test_combo_dinamico_expande_subentradas_con_prefijo(self):
        for widgets, expected in [
            (["scale dimensions", 512, 768, "center", "area"], {"resize_type": "scale dimensions", "resize_type.width": 512, "resize_type.height": 768, "resize_type.crop": "center", "scale_method": "area"}),
            (["scale by", 1.5, "lanczos"], {"resize_type": "scale by", "resize_type.scale": 1.5, "scale_method": "lanczos"}),
        ]:
            api, warnings = convert({"nodes": [node(1, "ResizeImageMaskNode", [inp("input", "IMAGE", None)], widgets)], "links": []}, OBJECT_INFO)
            self.assertEqual(warnings, [])
            self.assertEqual(api["1"]["inputs"], expected)

    def test_nodo_desconocido_se_avisa_y_los_valores_sobrantes_tambien(self):
        api, warnings = convert({"nodes": [node(1, "NodoQueNoExiste", [inp("x", "INT", None, widget=True)], [5])], "links": []}, OBJECT_INFO)
        self.assertEqual(api["1"]["inputs"], {"x": 5})
        self.assertTrue(any("no existe en object_info" in w for w in warnings))
        _, warnings = convert({"nodes": [node(1, "EmptyLatentImage", widgets=[1, 2, 3, "extra", "otro"])], "links": []}, OBJECT_INFO)
        self.assertTrue(any("sobran 2 valores" in w for w in warnings))

    def test_formato_api_pasa_sin_cambios(self):
        api = {"1": {"class_type": "X", "inputs": {}}}
        self.assertEqual(convert(api, OBJECT_INFO), (api, []))


def subgraph_workflow():
    """Un subgrafo "Redimensionar" con: entrada de imagen enlazada, ancho promovido como widget, y una salida."""
    inner = {
        "id": "sg-1", "name": "Redimensionar",
        "inputs": [{"name": "image", "type": "IMAGE", "linkIds": [1]}, {"name": "value", "type": "INT", "linkIds": [2]}],
        "outputs": [{"name": "IMAGE", "type": "IMAGE", "linkIds": [3]}],
        "nodes": [
            node(10, "ResizeImageMaskNode", [inp("input", "IMAGE", 1), inp("resize_type.width", "INT", 2, widget=True)], ["scale dimensions", 111, 222, "center", "area"]),
            node(11, "ImageInvert", [inp("image", "IMAGE", 4)], outputs=[{"type": "IMAGE"}]),
        ],
        "links": [
            {"id": 1, "origin_id": -10, "origin_slot": 0, "target_id": 10, "target_slot": 0, "type": "IMAGE"},
            {"id": 2, "origin_id": -10, "origin_slot": 1, "target_id": 10, "target_slot": 1, "type": "INT"},
            {"id": 4, "origin_id": 10, "origin_slot": 0, "target_id": 11, "target_slot": 0, "type": "IMAGE"},
            {"id": 3, "origin_id": 11, "origin_slot": 0, "target_id": -20, "target_slot": 0, "type": "IMAGE"},
        ],
    }
    return {
        "nodes": [
            node(1, "LoadImage", widgets=["a.png", "image"], outputs=[{"type": "IMAGE"}]),
            node(5, "sg-1", [inp("image", "IMAGE", 7), inp("value", "INT", None, widget=True)], [640], outputs=[{"type": "IMAGE"}]),
            node(6, "SaveImage", [inp("images", "IMAGE", 8)], ["out"]),
        ],
        "links": [[7, 1, 0, 5, 0, "IMAGE"], [8, 5, 0, 6, 0, "IMAGE"]],
        "definitions": {"subgraphs": [inner]},
    }


class SubgraphTests(unittest.TestCase):
    def test_entrada_promovida_sin_valor_en_instancia_usa_el_widget_interno_para_otros_destinos(self):
        # Como en la plantilla SCAIL-2: la entrada `value` del subgrafo alimenta el widget de un nodo interno (que guarda
        # el valor, 333) y además otra entrada enlazada; la instancia no trae widgets_values.
        workflow = subgraph_workflow()
        inner = workflow["definitions"]["subgraphs"][0]
        inner["nodes"].append(node(12, "EmptyLatentImage", [inp("width", "INT", 9, widget=True), inp("height", "INT", 5)], [333, 0, 1]))
        inner["nodes"][0]["widgets_values"] = ["scale dimensions", 333, 222, "center", "area"]
        inner["links"].append({"id": 5, "origin_id": -10, "origin_slot": 1, "target_id": 12, "target_slot": 1, "type": "INT"})
        inner["links"].append({"id": 9, "origin_id": -10, "origin_slot": 1, "target_id": 12, "target_slot": 0, "type": "INT"})
        inner["inputs"][1]["linkIds"] = [2, 5, 9]
        workflow["nodes"][1]["widgets_values"] = []
        api, _ = convert(workflow, OBJECT_INFO)
        self.assertEqual(api["5:12"]["inputs"]["height"], 333, "el destino enlazado recibe el valor del widget interno")

    def test_aplana_subgrafo_con_ids_compuestos_y_valores_de_la_instancia(self):
        api, warnings = convert(subgraph_workflow(), OBJECT_INFO)
        self.assertEqual(warnings, [])
        self.assertEqual(set(api), {"1", "5:10", "5:11", "6"})
        self.assertEqual(api["5:10"]["inputs"]["input"], ["1", 0], "la entrada del subgrafo se resuelve al nodo exterior")
        self.assertEqual(api["5:10"]["inputs"]["resize_type.width"], 640, "el valor del widget promovido viene de la instancia")
        self.assertEqual(api["5:10"]["inputs"]["resize_type.height"], 222)
        self.assertEqual(api["6"]["inputs"]["images"], ["5:11", 0], "la salida del subgrafo se resuelve al nodo interior")

    def test_subgrafos_anidados(self):
        workflow = subgraph_workflow()
        outer = {
            "id": "sg-0", "name": "Exterior",
            "inputs": [{"name": "image", "type": "IMAGE", "linkIds": [1]}],
            "outputs": [{"name": "IMAGE", "type": "IMAGE", "linkIds": [2]}],
            "nodes": [node(3, "sg-1", [inp("image", "IMAGE", 1), inp("value", "INT", None, widget=True)], [321], outputs=[{"type": "IMAGE"}])],
            "links": [
                {"id": 1, "origin_id": -10, "origin_slot": 0, "target_id": 3, "target_slot": 0, "type": "IMAGE"},
                {"id": 2, "origin_id": 3, "origin_slot": 0, "target_id": -20, "target_slot": 0, "type": "IMAGE"},
            ],
        }
        workflow["definitions"]["subgraphs"].append(outer)
        workflow["nodes"][1] = node(5, "sg-0", [inp("image", "IMAGE", 7)], [], outputs=[{"type": "IMAGE"}])
        api, warnings = convert(workflow, OBJECT_INFO)
        self.assertEqual(warnings, [])
        self.assertEqual(set(api), {"1", "5:3:10", "5:3:11", "6"})
        self.assertEqual(api["5:3:10"]["inputs"]["input"], ["1", 0])
        self.assertEqual(api["5:3:10"]["inputs"]["resize_type.width"], 321)
        self.assertEqual(api["6"]["inputs"]["images"], ["5:3:11", 0])

    def test_subgrafo_omitido_o_con_valores_de_menos_avisa(self):
        workflow = subgraph_workflow()
        workflow["nodes"][1]["widgets_values"] = [640, 5]
        _, warnings = convert(workflow, OBJECT_INFO)
        self.assertEqual(sum("2 valores para 1 widgets promovidos" in w for w in warnings), 1, "la advertencia no se repite")
        workflow["nodes"][1]["widgets_values"] = []
        api, warnings = convert(workflow, OBJECT_INFO)
        self.assertEqual(warnings, [])
        self.assertEqual(api["5:10"]["inputs"]["resize_type.width"], 111, "sin valores en la instancia se conservan los internos")


class CliTests(unittest.TestCase):
    def test_cli_convierte_lista_de_plantillas_y_escribe_informe(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            (tmp_path / "oi.json").write_text(json.dumps(OBJECT_INFO), encoding="utf-8")
            (tmp_path / "t").mkdir()
            (tmp_path / "t" / "uno.json").write_text(json.dumps({"nodes": [node(1, "LoadImage", widgets=["a.png", "image"])], "links": []}), encoding="utf-8")
            (tmp_path / "lista.txt").write_text("# comentario\nuno\n\nfalta  # no existe\n", encoding="utf-8")
            status = main(["--object-info", str(tmp_path / "oi.json"), "--templates-dir", str(tmp_path / "t"), "--list", str(tmp_path / "lista.txt"),
                           "--out-dir", str(tmp_path / "out"), "--report", str(tmp_path / "r.json")])
            self.assertEqual(status, 1, "una plantilla inexistente hace fallar la orden")
            self.assertEqual(json.loads((tmp_path / "out" / "uno.api.json").read_text(encoding="utf-8")), {"1": {"class_type": "LoadImage", "inputs": {"image": "a.png"}, "_meta": {"title": "LoadImage"}}})
            report = json.loads((tmp_path / "r.json").read_text(encoding="utf-8"))
            self.assertEqual(report["uno"]["warnings"], [])
            self.assertIn("error", report["falta"])


if __name__ == "__main__":
    unittest.main()
