const ALLOWED_TOPICS = new Set([
  "Original or licensing inquiry",
  "Prints & English catalogue waitlist",
  "Exhibition or press",
  "General inquiry",
]);

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (origin === "https://lemekhov.com" || origin === "https://www.lemekhov.com") {
    return true;
  }
  try {
    const u = new URL(origin);
    return u.protocol === "https:" && u.hostname.endsWith(".workers.dev");
  } catch {
    return false;
  }
}

function cleanText(val, maxLen) {
  if (typeof val !== "string") return "";
  return val.replace(/\r\n?/g, "\n").trim().slice(0, maxLen);
}

async function handleInquire(request, env) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: { Allow: "POST, OPTIONS" },
    });
  }
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, {
      Allow: "POST, OPTIONS",
    });
  }

  const origin = request.headers.get("Origin");
  if (!isAllowedOrigin(origin)) {
    return json({ ok: false, error: "forbidden_origin" }, 403);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid request body." }, 400);
  }
  if (!body || typeof body !== "object") {
    return json({ ok: false, error: "Invalid request body." }, 400);
  }

  // Honeypot anti-spam trap: silently succeed without sending mail.
  if (typeof body.website === "string" && body.website.trim().length > 0) {
    return json({ ok: true });
  }

  const email = cleanText(body.email, 160);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return json({ ok: false, error: "Please enter a valid email address." }, 400);
  }

  const rawTopic = cleanText(body.topic, 80);
  const topic = ALLOWED_TOPICS.has(rawTopic) ? rawTopic : "General inquiry";
  const sheet = cleanText(body.sheet, 160);
  const message = cleanText(body.message, 2500);

  if (!env.RESEND_API_KEY) {
    return json({ ok: false, error: "not_configured" }, 503);
  }

  const subject = sheet
    ? `[lemekhov.com] ${topic}: ${sheet}`
    : `[lemekhov.com] ${topic}`;

  const lines = [
    `Topic: ${topic}`,
    `From: ${email}`,
    ...(sheet ? [`Sheet: ${sheet}`] : []),
    `Country: ${request.cf?.country || "unknown"}`,
    `Time: ${new Date().toISOString()}`,
    "",
    message || "(No message entered — waitlist / contact request)",
  ];

  let res;
  try {
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "Sergei Lemekhov Archive <archive@lemekhov.com>",
        to: ["archive@lemekhov.com"],
        reply_to: email,
        subject,
        text: lines.join("\n"),
      }),
    });
  } catch {
    return json({ ok: false, error: "delivery_failed" }, 502);
  }

  if (!res.ok) {
    return json({ ok: false, error: "delivery_failed" }, 502);
  }

  return json({ ok: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/inquire") {
      return handleInquire(request, env);
    }
    if (url.pathname.startsWith("/api/")) {
      return json({ ok: false, error: "not_found" }, 404);
    }
    return env.ASSETS.fetch(request);
  },
};
