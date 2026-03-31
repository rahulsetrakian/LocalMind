export const dynamic = "force-dynamic";

export async function POST(req: Request) {
    const ollamaUrl = process.env.OLLAMA_URL;

    if (!ollamaUrl) {
        return new Response(JSON.stringify({ error: "OLLAMA_URL is not configured" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
        });
    }

    let name = "";
    try {
        const raw = await req.text();
        if (raw?.trim()) {
            const parsed = JSON.parse(raw) as { name?: string };
            name = typeof parsed?.name === "string" ? parsed.name.trim() : "";
        }
    } catch {
        return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
        });
    }

    if (!name) {
        return new Response(JSON.stringify({ error: "name is required" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
        });
    }

    let res: Response;
    try {
        res = await fetch(ollamaUrl + "/api/show", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name }),
            signal: AbortSignal.timeout(5000),
        });
    } catch {
        return new Response(JSON.stringify({ error: "Could not connect to Ollama" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
        });
    }

    if (!res.ok) {
        return new Response(JSON.stringify({ error: "Failed to fetch model info" }), {
            status: res.status,
            headers: { "Content-Type": "application/json" },
        });
    }

    const data = await res.json().catch(() => null);
    if (!data) {
        return new Response(JSON.stringify({ error: "Upstream returned non-JSON model info" }), {
            status: 502,
            headers: { "Content-Type": "application/json" },
        });
    }

    return new Response(JSON.stringify(data), {
        headers: { "Content-Type": "application/json" },
    });
}
