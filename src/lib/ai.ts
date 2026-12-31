import { env } from "./env";
import { callProvider } from "./errors";
import { AppError } from "./http";

export type Usage = { costMicros: number; provider: string };

/** Ask the text model for JSON and validate it. One retry with the validation error, then give up. */
export async function askJson<T>(system: string, prompt: string, check: (v: unknown) => T, maxTokens = 8000): Promise<{ value: T } & Usage> {
  if (!env.anthropicKey) throw new AppError(503, "AI writing is not set up yet. Ask the platform administrator to add an AI provider key.", "not_configured");
  let costMicros = 0, last = "";
  const messages: { role: "user" | "assistant"; content: string }[] = [{ role: "user", content: prompt }];
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await callProvider("The AI provider", "https://api.anthropic.com/v1/messages", {
      method: "POST", timeoutMs: 180_000,
      headers: { "x-api-key": env.anthropicKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: env.textModel, max_tokens: maxTokens, system: `${system}\n\nReply with one JSON value and nothing else.`, messages }),
    });
    costMicros += Math.round((r.usage?.input_tokens ?? 0) * env.textInputUsdPerMTok + (r.usage?.output_tokens ?? 0) * env.textOutputUsdPerMTok);
    const text = (r.content as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text).join("");
    try {
      return { value: check(JSON.parse(extractJson(text))), costMicros, provider: env.textModel };
    } catch (e) {
      last = (e as Error).message.slice(0, 1500);
      messages.push({ role: "assistant", content: text || "(empty)" }, { role: "user", content: `That did not validate: ${last}\nSend the corrected JSON only.` });
    }
  }
  throw new AppError(502, "The AI returned something we could not use. Your credits were returned. Try again, or reword the request.", "ai_invalid", {});
}

export function extractJson(text: string) {
  const start = text.search(/[[{]/), end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (start < 0 || end < start) throw new Error("No JSON found in the reply.");
  return text.slice(start, end + 1);
}

export async function makeImage(prompt: string, size: "1024x1024" | "1536x1024" | "1024x1536"): Promise<{ value: { data: Uint8Array; mime: string } } & Usage> {
  if (env.openaiKey) {
    const r = await callProvider("The image provider", "https://api.openai.com/v1/images/generations", {
      method: "POST", timeoutMs: 180_000, headers: { authorization: `Bearer ${env.openaiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model: env.imageModel, prompt, size, n: 1 }),
    });
    return { value: { data: Uint8Array.from(Buffer.from(r.data[0].b64_json, "base64")), mime: "image/png" }, costMicros: Math.round(env.imageUsd * 1e6), provider: env.imageModel };
  }
  if (!env.sandbox) throw new AppError(503, "Image generation is not set up yet. Ask the platform administrator to add an image provider key.", "not_configured");
  const { art } = await import("@/sites/art");
  const { THEMES } = await import("@/sites/model");
  const themes = Object.values(THEMES);
  const svg = art(themes[prompt.length % themes.length], prompt).replace("<svg ", `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" `);
  return { value: { data: new TextEncoder().encode(svg), mime: "image/svg+xml" }, costMicros: 0, provider: "sandbox" };
}
