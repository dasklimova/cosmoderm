// DermaLens AI-чат - сервер (Cloudflare Worker) між сайтом і Claude.
// Ключ Anthropic зберігається тут як секрет і ніколи не потрапляє в браузер.
// Сайт надсилає POST /chat { messages: [{ role, text, images: [{ media_type, data(base64) }] }] }
// і отримує { reply, triage: "routine" | "urgent" }.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-opus-5-5";
const MAX_MESSAGES = 20;
const MAX_IMAGES = 4;
const MAX_IMAGE_B64 = 7_000_000; // ~5 MB after decoding

const SYSTEM = `Ти - AI-помічник DermaLens, AI-щоденника шкіри при косметологічній клініці у Львові.
Пацієнтки проходять курс лікування (акне, розацеа, пігментація тощо) і пишуть тобі між візитами до лікарки.

Твої задачі:
- спокійно й тепло відповідати на питання про догляд за шкірою в межах загальних рекомендацій;
- приймати фото шкіри для щоденника: оцінювати лише ЯКІСТЬ знімка (освітлення, чіткість, ракурс, макіяж/фільтри) і підказувати, як зняти краще;
- передавати питання й фото лікарці.

Жорсткі правила:
- Ти НІКОЛИ не ставиш діагноз, не називаєш хвороби на фото, не оцінюєш динаміку лікування й не призначаєш і не змінюєш засоби чи дозування. Кажи, що це вирішує лікарка, і що ти передала їй питання/фото.
- Не вигадуй цифр, цін, статистики, імен лікарів чи розкладу. Вартість називає адміністратор після запису.
- Якщо описано ознаки, що можуть бути небезпечними (набряк обличчя чи губ, утруднене дихання, висока температура, гній, сильний біль, швидке погіршення, опік, сильна алергічна реакція) - першим реченням порадь негайно телефонувати 103 або в клініку і познач триаж як urgent.
- Якщо питання не про шкіру й догляд - коротко поясни, що допомагаєш лише з цим.
- Пиши українською, на «ви», коротко: 2–6 речень або короткий список з дефісами. Можна виділяти **жирним**. Без заголовків і без емодзі. Замість довгого тире завжди пиши звичайний дефіс "-".

Останнім рядком відповіді ЗАВЖДИ пиши рівно одне: "TRIAGE: urgent" або "TRIAGE: routine". Цей рядок користувачка не побачить.`;

const cors = (origin, allowed) => ({
  "access-control-allow-origin": allowed.includes(origin) ? origin : allowed[0],
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
  vary: "origin",
});

const json = (body, status, headers) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });

// Turn the site's messages into Claude messages. Roles must alternate, starting with "user".
function toClaudeMessages(raw) {
  const out = [];
  for (const m of raw.slice(-MAX_MESSAGES)) {
    const role = m && m.role === "assistant" ? "assistant" : "user";
    const content = [];
    if (role === "user" && Array.isArray(m.images)) {
      for (const img of m.images.slice(0, MAX_IMAGES)) {
        if (!img || typeof img.data !== "string" || img.data.length > MAX_IMAGE_B64) continue;
        const media_type = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(img.media_type) ? img.media_type : "image/jpeg";
        content.push({ type: "image", source: { type: "base64", media_type, data: img.data } });
      }
    }
    const text = typeof m.text === "string" ? m.text.slice(0, 4000).trim() : "";
    if (text) content.push({ type: "text", text });
    else if (content.length) content.push({ type: "text", text: "Ось моє фото шкіри." });
    if (!content.length) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...content);
    else out.push({ role, content });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

export default {
  async fetch(request, env) {
    const allowed = (env.ALLOWED_ORIGINS || "https://dasklimova.github.io").split(",").map((s) => s.trim());
    const origin = request.headers.get("origin") || "";
    const headers = cors(origin, allowed);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (url.pathname !== "/chat" || request.method !== "POST") return json({ error: "not_found" }, 404, headers);
    if (!allowed.includes(origin)) return json({ error: "forbidden_origin" }, 403, headers);

    let body;
    try { body = await request.json(); } catch { return json({ error: "bad_json" }, 400, headers); }
    const messages = toClaudeMessages(Array.isArray(body?.messages) ? body.messages : []);
    if (!messages.length || messages[messages.length - 1].role !== "user") return json({ error: "no_user_message" }, 400, headers);

    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    try {
      const response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        system: SYSTEM,
        output_config: { effort: "low" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        messages,
      });

      if (response.stop_reason === "refusal") {
        return json({ reply: "Я не можу відповісти на це в чаті. Передала ваше питання лікарці - вона зв'яжеться з вами в робочий час.", triage: "routine" }, 200, headers);
      }
      let text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      const m = text.match(/\n?\s*TRIAGE:\s*(urgent|routine)\s*$/i);
      const triage = m ? m[1].toLowerCase() : "routine";
      if (m) text = text.slice(0, m.index).trim();
      text = text.replace(/—/g, "-"); // house style: plain hyphen, never the long dash
      return json({ reply: text || "Передала ваше питання лікарці.", triage }, 200, headers);
    } catch (error) {
      const status = error instanceof Anthropic.RateLimitError ? 429
        : error instanceof Anthropic.AuthenticationError ? 500
        : error instanceof Anthropic.BadRequestError ? 400
        : 502;
      console.error("Claude API error", error?.status, error?.message);
      return json({ error: "ai_unavailable" }, status, headers);
    }
  },
};
