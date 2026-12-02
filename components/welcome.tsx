"use client";

import { DEFAULT_DESCRIBER } from "../lib/model.ts";

const SUGGESTIONS = [
  { name: "qwen3vl_8b_int8_convrot.safetensors", label: "Qwen3-VL 8B · INT8", size: "9.35 GB", note: "Predeterminado de Nexusjutsu", url: "https://huggingface.co/Comfy-Org/Qwen3-VL/blob/main/text_encoders/qwen3vl_8b_int8_convrot.safetensors" },
  { name: "qwen3vl_4b_fp8_scaled.safetensors", label: "Qwen3-VL 4B · FP8", size: "5.24 GB", note: "Alternativa Qwen más pequeña", url: "https://huggingface.co/Comfy-Org/Qwen3-VL/blob/main/text_encoders/qwen3vl_4b_fp8_scaled.safetensors" },
  { name: "gemma4_e2b_it_int8_convrot.safetensors", label: "Gemma 4 E2B · INT8", size: "5.2 GB", note: "Alternativa de visión más pequeña", url: "https://huggingface.co/Comfy-Org/gemma-4/blob/main/text_encoders/gemma4_e2b_it_int8_convrot.safetensors" },
];

export function Welcome({ value, options, onChange, loading, error, onRefresh, onContinue }: {
  value: string; options: string[]; onChange: (value: string) => void; loading: boolean; error: string;
  onRefresh: () => void; onContinue: () => void;
}) {
  const installed = !error && options.includes(value);
  const suggested = SUGGESTIONS.filter((model) => options.includes(model.name));
  const other = options.filter((name) => !SUGGESTIONS.some((model) => model.name === name));

  return <main className="shell welcome">
    <header className="top"><div className="brand">
      <span className="mark" aria-hidden>忍</span>
      <div><h1>Nexusjutsu</h1><p>Modelos abiertos. Tu vídeo. Tu GPU.</p></div>
    </div></header>

    <section className="welcome-intro">
      <p className="eyebrow">ANTES DE TU PRIMERA SUSTITUCIÓN</p>
      <h2>Te damos la bienvenida a Nexusjutsu.</h2>
      <p>Dale un nuevo reparto a tu vídeo, cambia un objeto o reconstruye la escena. Empieza eligiendo el modelo que ayuda a Nexusjutsu a entender lo que ve.</p>
      <ol className="welcome-flow">
        <li><strong>Ver y describir</strong><span>Un modelo de visión y lenguaje lee tus fotos y los fotogramas del vídeo, identifica a las personas y redacta las descripciones.</span></li>
        <li><strong>Seguir la edición</strong><span>SAM sigue a las personas o cosas que quieres cambiar.</span></li>
        <li><strong>Crear el vídeo</strong><span>MiniMax H3 usa esas descripciones y referencias para generar el resultado.</span></li>
      </ol>
    </section>

    <section className="panel welcome-picker" aria-labelledby="describer-heading">
      <div><p className="eyebrow">01 / ELIGE TU DESCRIPTOR VISUAL</p>
        <h2 id="describer-heading">Un modelo que sabe ver y escribir.</h2>
        <p className="hint">Usa un modelo de visión y lenguaje (VLM) que entienda imágenes y genere texto. Esta elección también se aplica a Buscar personas.</p>
      </div>
      <label htmlFor="describer">Descriptor visual</label>
      <select id="describer" className="file-name" value={value} onChange={(event) => onChange(event.target.value)} disabled={loading} aria-describedby="describer-help">
        {!options.includes(value) && <option value={value}>{value}{loading ? " — comprobando…" : " — no instalado"}</option>}
        {suggested.length > 0 && <optgroup label="Modelos sugeridos instalados en ComfyUI">
          {suggested.map((model) => <option key={model.name} value={model.name}>{model.label}{model.name === DEFAULT_DESCRIBER ? " (predeterminado)" : ""}</option>)}
        </optgroup>}
        {other.length > 0 && <optgroup label="Otros modelos instalados: comprueba que admitan visión">
          {other.map((name) => <option key={name} value={name}>{name}</option>)}
        </optgroup>}
      </select>
      <p id="describer-help" className="hint">Los demás modelos deben funcionar con los nodos CLIPLoader y Generate Text de ComfyUI, incluida la entrada de imágenes y fotogramas de vídeo. Que un archivo aparezca aquí confirma que está instalado, no que admita visión. No se pueden usar modelos que solo manejen texto ni archivos GGUF que necesiten otro cargador.</p>
      <p className="hint">El codificador de texto de MiniMax H3 se gestiona aparte, en Componentes del modelo. Aquí elige un modelo completo de visión y lenguaje, no un codificador específico de H3.</p>

      <div className="welcome-install">
        <strong>Primero coloca el modelo en esta carpeta</strong>
        <code>ComfyUI\models\text_encoders</code>
        <p className="hint">Usa la carpeta donde instalaste ComfyUI. Añade un modelo compatible de un solo archivo con sus pesos de visión y actualiza la lista. Si sigue sin aparecer, reinicia ComfyUI y vuelve a actualizar.</p>
        <div className="row"><span className="hint" role="status">{loading ? "Leyendo los modelos instalados…" : error ? "La lista de modelos de ComfyUI no está disponible" : installed ? "El archivo elegido está instalado" : "El archivo elegido no está instalado"}</span>
          <button className="secondary" disabled={loading} onClick={onRefresh}>{loading ? "Actualizando…" : "Actualizar modelos"}</button></div>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </section>

    <section className="panel welcome-memory" aria-labelledby="vram-heading">
      <div><p className="eyebrow">02 / DEJA ESPACIO PARA EL TRABAJO</p><h2 id="vram-heading">Elige según tu VRAM disponible.</h2></div>
      <p className="hint">Si tu VRAM es limitada, empieza con un modelo cuantizado más pequeño, como Qwen3-VL 4B FP8 o Gemma 4 E2B INT8. Si te sobra margen, conserva el Qwen3-VL 8B INT8 predeterminado. Mayor precisión suele requerir más memoria.</p>
      <div className="welcome-table"><table>
        <caption>Ejemplos disponibles como archivos de modelo de ComfyUI</caption>
        <thead><tr><th scope="col">Modelo</th><th scope="col">Tamaño del archivo</th><th scope="col">Uso</th></tr></thead>
        <tbody>{SUGGESTIONS.map((model) => <tr key={model.name}>
          <th scope="row"><a href={model.url} target="_blank" rel="noreferrer">{model.label}</a></th>
          <td>{model.size}</td><td>{model.note}</td>
        </tr>)}</tbody>
      </table></div>
      <p className="hint">El tamaño del archivo es solo una referencia del espacio que ocupan los pesos, no un requisito de VRAM. Las imágenes, los fotogramas, el contexto y la memoria de trabajo necesitan espacio extra. ComfyUI puede descargar parte a la RAM del sistema, lo que es más lento. La generación de vídeo con H3 tiene sus propias necesidades de memoria, mayores; esta elección por sí sola no garantiza que quepa una sustitución completa.</p>
      <p className="hint">Gemma necesita una versión con soporte de visión. Los modelos alternativos pueden cambiar la calidad de las descripciones y la fiabilidad al emparejar personas; los flujos de Nexusjutsu usan Qwen3-VL 8B de forma predeterminada.</p>
    </section>

    <footer className="welcome-actions">
      <div><strong>Tu elección se queda en este navegador.</strong><p className="hint">Vuelve a abrir Bienvenida y modelos cuando quieras para cambiarla.</p></div>
      <div className="row"><button className="secondary" onClick={onContinue}>Configurar más tarde</button>
        <button className="primary" disabled={loading || !installed} onClick={onContinue}>Continuar a Nexusjutsu →</button></div>
    </footer>
  </main>;
}
