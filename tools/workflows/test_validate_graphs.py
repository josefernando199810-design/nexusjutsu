"""Prueba validate_graphs.py contra un ComfyUI simulado (sondas de carpeta, archivos vacíos, node_errors, cola).
Ejecutar: python3 -I -m unittest discover -s tools/workflows"""
import json
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import validate_graphs as vg  # noqa: E402

FOLDERS = ["checkpoints", "diffusion_models", "vae"]


class FakeComfy:
    """Imita lo mínimo de ComfyUI: object_info según los archivos presentes, /models, /prompt, /queue, /interrupt."""

    def __init__(self, root: Path):
        self.root = root
        self.calls: list[str] = []
        self.posted: list[dict] = []
        for folder in FOLDERS:
            (root / "models" / folder).mkdir(parents=True, exist_ok=True)
        (root / "input").mkdir(parents=True, exist_ok=True)

    def listing(self, directory: Path) -> list[str]:
        return sorted(str(p.relative_to(directory)).replace("\\", "/") for p in directory.rglob("*") if p.is_file())

    def object_info(self) -> dict:
        return {
            "UNETLoader": {"input": {"required": {"unet_name": [self.listing(self.root / "models" / "diffusion_models"), {}]}}},
            "VAELoader": {"input": {"required": {"vae_name": [self.listing(self.root / "models" / "vae"), {}]}}},
            "LoadImage": {"input": {"required": {"image": [[n for n in self.listing(self.root / "input") if n.endswith(".png")], {"image_upload": True}]}}},
            "SaveImage": {"input": {"required": {"images": ["IMAGE", {}], "filename_prefix": ["STRING", {}]}}},
            "KSamplerLite": {"input": {"required": {"sampler_name": [["euler", "uni_pc"], {}]}}},
        }

    def validate(self, prompt: dict) -> tuple[int, dict]:
        info = self.object_info()
        errors: dict[str, dict] = {}
        for node_id, node in prompt.items():
            for name, value in node["inputs"].items():
                spec = (info[node["class_type"]]["input"]["required"]).get(name)
                if isinstance(value, str) and spec and isinstance(spec[0], list) and value not in spec[0]:
                    errors.setdefault(node_id, {"class_type": node["class_type"], "errors": [], "dependent_outputs": []})["errors"].append(
                        {"type": "value_not_in_list", "message": "Value not in list", "details": f"{name}: '{value}' not in list", "extra_info": {"input_name": name, "received_value": value}})
        if errors:
            return 400, {"error": {"type": "prompt_outputs_failed_validation", "message": "Prompt outputs failed validation", "details": ""}, "node_errors": errors}
        return 200, {"prompt_id": "abc", "number": 1, "node_errors": {}}


def start(fake: FakeComfy) -> tuple[HTTPServer, str]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, status: int, body):
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            fake.calls.append(f"GET {self.path}")
            if self.path == "/object_info":
                self.reply(200, fake.object_info())
            elif self.path == "/models":
                self.reply(200, FOLDERS)
            elif self.path == "/queue":
                self.reply(200, {"queue_running": [], "queue_pending": []})
            else:
                self.reply(404, {})

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            fake.calls.append(f"POST {self.path}")
            if self.path == "/prompt":
                fake.posted.append(body["prompt"])
                self.reply(*fake.validate(body["prompt"]))
            else:
                self.reply(200, {})

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}"


GOOD = {
    "1": {"class_type": "UNETLoader", "inputs": {"unet_name": "wan/modelo_grande.safetensors"}},
    "2": {"class_type": "VAELoader", "inputs": {"vae_name": "vae.safetensors"}},
    "3": {"class_type": "LoadImage", "inputs": {"image": "entrada.png"}},
    "4": {"class_type": "SaveImage", "inputs": {"images": ["3", 0], "filename_prefix": "x"}},
}


class ValidateGraphTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.fake = FakeComfy(self.root)
        self.server, self.url = start(self.fake)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def test_crea_archivos_vacios_en_la_carpeta_correcta_y_valida(self):
        info = self.fake.object_info()
        probes = vg.place_probes(self.url, self.root)
        report = vg.validate_graph(self.url, GOOD, info, probes, "cid")
        self.assertTrue(report["ok"], report)
        self.assertEqual(report["invalid_inputs"], [])
        self.assertEqual((self.root / "models" / "diffusion_models" / "wan" / "modelo_grande.safetensors").read_bytes(), b"")
        self.assertTrue((self.root / "models" / "vae" / "vae.safetensors").exists())
        self.assertTrue((self.root / "input" / "entrada.png").read_bytes().startswith(b"\x89PNG"))
        self.assertIn("POST /interrupt", self.fake.calls)
        self.assertIn("POST /queue", self.fake.calls)

    def test_valor_invalido_no_es_un_archivo_y_se_informa_como_entrada_invalida(self):
        graph = {"1": {"class_type": "KSamplerLite", "inputs": {"sampler_name": "no_existe"}}}
        probes = vg.place_probes(self.url, self.root)
        report = vg.validate_graph(self.url, graph, self.fake.object_info(), probes, "cid")
        self.assertFalse(report["ok"])
        self.assertEqual(report["http_status"], 400)
        self.assertEqual(report["invalid_inputs"][0]["input"], "sampler_name")
        self.assertEqual(report["invalid_inputs"][0]["received"], "no_existe")
        self.assertEqual(report["invalid_inputs"][0]["type"], "value_not_in_list")
        self.assertEqual(report["created_files"], [])

    def test_nodos_que_faltan_se_listan_y_no_se_envia_el_grafo(self):
        graph = {"1": {"class_type": "NodoDeOtroPaquete", "inputs": {}}, "2": {"class_type": "NodoDeOtroPaquete", "inputs": {}}}
        report = vg.validate_graph(self.url, graph, self.fake.object_info(), {}, "cid")
        self.assertEqual(report["missing_nodes"], [{"class_type": "NodoDeOtroPaquete", "nodes": ["1", "2"]}])
        self.assertFalse(report["ok"])
        self.assertEqual(self.fake.posted, [])

    def test_rutas_inseguras_no_salen_de_la_carpeta(self):
        graph = {"1": {"class_type": "UNETLoader", "inputs": {"unet_name": "../../fuera.safetensors"}}}
        probes = vg.place_probes(self.url, self.root)
        report = vg.validate_graph(self.url, graph, self.fake.object_info(), probes, "cid")
        self.assertEqual(report["unresolved_files"][0]["reason"], "ruta no segura")
        self.assertFalse((self.root / "fuera.safetensors").exists())
        self.assertFalse(report["ok"])

    def test_cli_nuevo_falla_y_heredado_con_nodos_ausentes_solo_informa(self):
        graphs = self.root / "g"
        graphs.mkdir()
        (graphs / "bueno.api.json").write_text(json.dumps(GOOD), encoding="utf-8")
        legacy = self.root / "legacy"
        legacy.mkdir()
        (legacy / "viejo.api.json").write_text(json.dumps({"1": {"class_type": "NodoPersonalizado", "inputs": {}}}), encoding="utf-8")
        reports = self.root / "reports"
        status = vg.main(["--base-url", self.url, "--comfy-dir", str(self.root), "--new", str(graphs), "--legacy", str(legacy), "--report-dir", str(reports)])
        self.assertEqual(status, 0)
        summary = (reports / "summary.md").read_text(encoding="utf-8")
        self.assertIn("informativo (faltan nodos)", summary)
        self.assertTrue(json.loads((reports / "heredado-viejo.json").read_text(encoding="utf-8"))["missing_nodes"])
        (graphs / "malo.api.json").write_text(json.dumps({"1": {"class_type": "NodoPersonalizado", "inputs": {}}}), encoding="utf-8")
        status = vg.main(["--base-url", self.url, "--comfy-dir", str(self.root), "--new", str(graphs), "--report-dir", str(reports)])
        self.assertEqual(status, 1, "un grafo nuevo con nodos ausentes hace fallar el trabajo")


if __name__ == "__main__":
    unittest.main()
