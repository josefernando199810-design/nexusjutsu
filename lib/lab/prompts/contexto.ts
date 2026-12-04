// Límite de contexto para "Creación de prompts" (Fase 7).
// Qué hace: estima tokens de forma conservadora (por defecto 3,5 caracteres/token, pensado para español) y recorta
// el historial conservando el mensaje de sistema y los últimos turnos. Nunca corta un mensaje a medias: o entra
// entero o se omite, y las omisiones se marcan con un aviso. Los adjuntos antiguos se resumen a una referencia.
// Al integrarse: ajustar `charsPerToken` con el tokenizador real del modelo elegido si el servidor lo expone.
// Sin verificar: exactitud del estimador frente a tokenizadores reales (es una cota aproximada).
import type { ChatMessage } from "./adaptador.ts";

export const DEFAULT_CHARS_PER_TOKEN = 3.5;
const OVERHEAD_PER_MESSAGE = 4;

export type ContextAttachment = { id: string; nombre: string };
export type ContextMessage = ChatMessage & { attachments?: ContextAttachment[]; attachmentContent?: string };

export function estimateTokens(text: string, charsPerToken = DEFAULT_CHARS_PER_TOKEN): number {
  if (!(charsPerToken > 0)) throw new Error("charsPerToken debe ser positivo.");
  return Math.ceil(text.length / charsPerToken);
}

const refs = (m: ContextMessage) => (m.attachments?.length ? `\n[Adjuntos: ${m.attachments.map((a) => `${a.nombre} (${a.id})`).join(", ")}; contenido omitido por límite de contexto]` : "");
const render = (m: ContextMessage, full: boolean): ChatMessage => ({ role: m.role, content: full && m.attachmentContent ? `${m.content}\n${m.attachmentContent}` : `${m.content}${m.attachmentContent || m.attachments?.length ? refs(m) : ""}` });

export type FitOptions = { maxContextTokens: number; reserveForReply?: number; charsPerToken?: number };
export type FitResult = { messages: ChatMessage[]; omitted: number; attachmentsSummarized: boolean; estimatedTokens: number; overflow: boolean };

export function fitContext(input: ContextMessage[], options: FitOptions): FitResult {
  const cpt = options.charsPerToken ?? DEFAULT_CHARS_PER_TOKEN;
  const budget = options.maxContextTokens - (options.reserveForReply ?? 0);
  const cost = (m: ChatMessage) => estimateTokens(m.content, cpt) + OVERHEAD_PER_MESSAGE;
  const sum = (ms: ChatMessage[]) => ms.reduce((t, m) => t + cost(m), 0);

  // 1) Todo completo.
  let full = input.map((m) => render(m, true));
  if (sum(full) <= budget) return { messages: full, omitted: 0, attachmentsSummarized: false, estimatedTokens: sum(full), overflow: false };

  // 2) Adjuntos solo completos en el último mensaje; el resto, referencia.
  const lastIdx = input.length - 1;
  full = input.map((m, i) => render(m, i === lastIdx));
  const hasAtt = input.some((m, i) => i !== lastIdx && (m.attachmentContent || m.attachments?.length));
  if (sum(full) <= budget) return { messages: full, omitted: 0, attachmentsSummarized: hasAtt, estimatedTokens: sum(full), overflow: false };

  // 3) Conservar sistema + últimos turnos enteros; omitir los más antiguos con aviso.
  const system = input.findIndex((m) => m.role === "system") === 0 ? 0 : -1;
  const rest = input.map((m, i) => ({ m, i })).filter((x) => x.i !== system);
  const aviso = (n: number): ChatMessage => ({ role: "system", content: `[Aviso: se omitieron ${n} mensaje(s) anteriores de la conversación por el límite de contexto del modelo.]` });
  const fixed = system === 0 ? [render(input[0], false)] : [];
  let remaining = budget - sum(fixed) - cost(aviso(rest.length));
  const kept: ChatMessage[] = [];
  for (let k = rest.length - 1; k >= 0; k--) {
    const item = render(rest[k].m, k === rest.length - 1 && rest[k].i === lastIdx ? true : false);
    const c = cost(item);
    if (c > remaining) break;
    remaining -= c;
    kept.unshift(item);
  }
  // Si ni el último mensaje cabe con adjuntos completos, reintentar resumido.
  if (kept.length === 0 && rest.length) {
    const item = render(rest[rest.length - 1].m, false);
    if (cost(item) <= budget - sum(fixed) - cost(aviso(rest.length))) kept.push(item);
  }
  const omitted = rest.length - kept.length;
  const messages = [...fixed, ...(omitted > 0 ? [aviso(omitted)] : []), ...kept];
  const estimatedTokens = sum(messages);
  return { messages, omitted, attachmentsSummarized: true, estimatedTokens, overflow: kept.length === 0 || estimatedTokens > budget };
}
