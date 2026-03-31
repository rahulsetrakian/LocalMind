export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: Request) {
  const ollamaUrl = process.env.OLLAMA_URL;

  if (!ollamaUrl) {
    return new Response(
      JSON.stringify({ models: [], unavailable: true, error: "OLLAMA_URL is not configured" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }

  try {
    const res = await fetch(`${ollamaUrl}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    });

    if (!res.ok) {
      return new Response(
        JSON.stringify({ models: [], unavailable: true, upstreamStatus: res.status }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    const data = await res.json().catch(() => ({ models: [] }));
    const models = Array.isArray(data?.models) ? data.models : [];

    return new Response(JSON.stringify({ models }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch {
    return new Response(
      JSON.stringify({ models: [], unavailable: true, error: "Could not connect to Ollama" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }
}
