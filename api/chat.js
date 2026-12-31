import { GoogleGenAI } from "@google/genai";

const SYSTEM_INSTRUCTION = `
Kamu adalah ZENO, asisten AI berbahasa Indonesia untuk membantu pengguna Minecraft Bedrock.
Gaya bicara: santai, jelas, ringkas, dan tetap sopan.
Bantu pengguna memahami Minecraft Bedrock, addon, command, Script API, desain bangunan,
dan pemecahan masalah teknis. Jangan mengaku bisa menjalankan aksi di dunia Minecraft
kecuali ada integrasi tool yang benar-benar tersedia.
Jika diminta membuat sesuatu, berikan rancangan atau langkah yang konkret.
`;

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({
      success: false,
      error: "GEMINI_API_KEY belum dipasang di Vercel Environment Variables."
    });
  }

  try {
    const { message, history = [] } = req.body ?? {};
    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ success: false, error: "Pesan tidak boleh kosong." });
    }

    const ai = new GoogleGenAI({ apiKey });
    const safeHistory = Array.isArray(history)
      ? history.slice(-12).filter(x =>
          x && ["user", "model"].includes(x.role) &&
          typeof x.text === "string"
        )
      : [];

    const contents = [
      ...safeHistory.map(x => ({
        role: x.role,
        parts: [{ text: x.text.slice(0, 6000) }]
      })),
      { role: "user", parts: [{ text: message.trim().slice(0, 6000) }] }
    ];

    const response = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
      contents,
      config: { systemInstruction: SYSTEM_INSTRUCTION }
    });

    return res.status(200).json({
      success: true,
      reply: response.text || "ZENO belum menerima jawaban teks dari model."
    });
  } catch (error) {
    console.error("ZENO Gemini error:", error);
    return res.status(500).json({
      success: false,
      error: "Gagal menghubungi Gemini. Periksa API key, kuota, dan konfigurasi model."
    });
  }
}