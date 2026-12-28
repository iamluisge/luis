import { watchBalance } from "@/lib/ai-balance";
import { watchCredit } from "@/lib/openai-credit";

export type AskFailure = "connection" | "invalid" | "key" | "limit" | "rejected";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getOutputText(payload: unknown): string | null {
  // "output_text" solo existe en los SDK; la API devuelve una lista de elementos.
  if (!isRecord(payload) || !Array.isArray(payload.output)) return null;
  const text = payload.output
    .flatMap((item: unknown) => isRecord(item) && item.type === "message" && Array.isArray(item.content) ? item.content : [])
    .flatMap((part: unknown) => isRecord(part) && part.type === "output_text" && typeof part.text === "string" ? [part.text] : [])
    .join("");
  return text || null;
}

/** Pregunta algo sobre una o más fotos y devuelve la respuesta con la forma pedida. */
export async function askAboutPhotos({ apiKey, task, instructions, text, photos, lowDetailPhotos = [], photoLabels, timeoutMs = 25_000, maxOutputTokens = 4000, schemaName, properties }: {
  apiKey: string;
  task: string;
  instructions: string;
  text: string;
  photos: string[];
  /** Van después de las otras y se miran en pequeño, para gastar menos. */
  lowDetailPhotos?: string[];
  /** Un título delante de cada foto, para que no confunda cuál es cuál. */
  photoLabels?: string[];
  timeoutMs?: number;
  maxOutputTokens?: number;
  schemaName: string;
  properties: Record<string, unknown>;
}): Promise<{ data: unknown; failure?: undefined } | { data?: undefined; failure: AskFailure }> {
  let response: Response;
  try {
    response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: "gpt-6-luna",
        reasoning: { effort: "low" },
        store: false,
        max_output_tokens: maxOutputTokens,
        input: [
          { role: "system", content: instructions },
          {
            role: "user",
            content: [
              { type: "input_text", text },
              ...photos.flatMap((photo, index) => [
                ...(photoLabels ? [{ type: "input_text", text: photoLabels[index] }] : []),
                { type: "input_image", image_url: photo, detail: "auto" },
              ]),
              ...lowDetailPhotos.map((photo) => ({ type: "input_image", image_url: photo, detail: "low" })),
            ],
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name: schemaName,
            strict: true,
            schema: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
          },
        },
      }),
    });
  } catch (error) {
    console.error(`OpenAI ${task} request failed.`, error);
    return { failure: "connection" };
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    console.error(`OpenAI ${task} failed.`, {
      status: response.status,
      message: isRecord(body) && isRecord(body.error) ? body.error.message : "Unknown provider error",
    });
    await watchCredit(response, JSON.stringify(body));
    return { failure: response.status === 401 ? "key" : response.status === 429 ? "limit" : "rejected" };
  }
  watchBalance();
  try {
    return { data: JSON.parse(getOutputText(body) ?? "") };
  } catch {
    console.error(`OpenAI ${task} returned no valid structured text.`);
    return { failure: "invalid" };
  }
}
