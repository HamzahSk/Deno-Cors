// main.ts
import { createSession } from "wreq";

// 🔥 Inisialisasi session wreq secara global (Top-Level Await)
// Ini membuat cookie tersimpan otomatis dan melakukan simulasi TLS fingerprinting (bypass anti-bot)
const session = await createSession({
  browser: "chrome_142",
  os: "windows",
});

Deno.serve(async (request) => {
  // Setup Header CORS agar proxy bisa diakses dari mana saja
  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, DELETE, OPTIONS, PATCH",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Expose-Headers": "*",
  };

  // Handle Preflight Request (OPTIONS)
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  const url = new URL(request.url);

  // ==========================================
  // ENDPOINT STATUS: /status atau ?status=true
  // ==========================================
  if (
    url.pathname.endsWith("/status") ||
    url.searchParams.get("status") === "true"
  ) {
    try {
      // Cek Outbound IP Server menggunakan wreq session
      const ipifyRes = await session.fetch("https://api.ipify.org?format=json");
      const ipifyData = await ipifyRes.json();

      // Ambil IP client
      const clientIp =
        request.headers.get("x-forwarded-for") ||
        request.headers.get("x-real-ip") ||
        "Unknown";

      return new Response(
        JSON.stringify({
          status: "online",
          runtime: "Deno Deploy",
          client_ip: clientIp,
          server_outbound_ip: ipifyData.ip,
          timestamp: new Date().toISOString(),
        }),
        {
          status: 200,
          headers: {
            ...corsHeaders,
            "content-type": "application/json",
          },
        }
      );
    } catch (err) {
      return new Response(
        JSON.stringify({
          status: "error",
          message: "Failed to fetch status: " + err.message,
        }),
        {
          status: 500,
          headers: {
            ...corsHeaders,
            "content-type": "application/json",
          },
        }
      );
    }
  }

  // ==========================================
  // PROXY LOGIC
  // ==========================================
  const targetUrl = url.searchParams.get("url");

  if (!targetUrl) {
    return new Response(
      JSON.stringify({
        status: false,
        message: "No URL provided",
      }),
      {
        status: 400,
        headers: {
          ...corsHeaders,
          "content-type": "application/json",
        },
      }
    );
  }

  try {
    // Decode URL target agar karakter seperti %3A dan %2F terbaca dengan benar
    const decodedTargetUrl = decodeURIComponent(targetUrl);

    // Salin header dari client
    const newHeaders = new Headers(request.headers);

    // Bersihkan header bawaan hosting/Cloudflare agar tidak bentrok dengan target
    newHeaders.delete("host");
    newHeaders.delete("cf-connecting-ip");
    newHeaders.delete("cf-worker");
    newHeaders.delete("cf-ray");
    newHeaders.delete("cf-visitor");
    newHeaders.delete("x-forwarded-host");
    newHeaders.delete("x-forwarded-proto");

    // Pastikan header dasar aman jika client tidak mengirimkannya
    if (!newHeaders.has("user-agent")) {
      newHeaders.set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");
    }
    if (!newHeaders.has("referer")) {
      newHeaders.set("Referer", new URL(decodedTargetUrl).origin);
    }

    // Cek apakah method mendukung body (POST, PUT, PATCH, dll)
    const hasBody = !["GET", "HEAD", "OPTIONS"].includes(request.method);
    let requestBody: ArrayBuffer | undefined = undefined;

    if (hasBody) {
      // Ambil body mentah sebagai ArrayBuffer untuk mendukung data besar (JSON, file, gambar base64)
      requestBody = await request.arrayBuffer();
    }

    // Request ke target menggunakan session wreq-js
    const response = await session.fetch(decodedTargetUrl, {
      method: request.method,
      headers: newHeaders,
      body: requestBody,
      redirect: "follow",
    });

    // Salin response headers dari target
    const modifiedHeaders = new Headers(response.headers);

    // Inject ulang CORS Headers agar bisa dibaca browser client
    Object.entries(corsHeaders).forEach(([key, value]) => {
      modifiedHeaders.set(key, value);
    });

    // Return stream secara langsung (Hemat RAM, performa tinggi khas Deno)
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: modifiedHeaders,
    });

  } catch (err) {
    return new Response(
      JSON.stringify({
        status: false,
        message: err.message,
      }),
      {
        status: 500,
        headers: {
          ...corsHeaders,
          "content-type": "application/json",
        },
      }
    );
  }
});
