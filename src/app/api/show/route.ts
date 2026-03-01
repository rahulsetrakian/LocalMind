export const dynamic = "force-dynamic";

export async function POST(req: Request) {
    const { name } = await req.json();
    const ollamaUrl = process.env.OLLAMA_URL;

    const res = await fetch(ollamaUrl + "/api/show", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
    });

    if (!res.ok) {
        return new Response(JSON.stringify({ error: "Failed to fetch model info" }), {
            status: res.status,
            headers: { "Content-Type": "application/json" },
        });
    }

    const data = await res.json();
    return new Response(JSON.stringify(data), {
        headers: { "Content-Type": "application/json" },
    });
}
