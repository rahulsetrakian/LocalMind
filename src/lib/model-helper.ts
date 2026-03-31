export function getSelectedModel(): string {
  if (typeof window !== "undefined") {
    const storedModel = localStorage.getItem("selectedModel");
    return storedModel || "gemma:2b";
  }

  // Default model
  return "gemma:2b";
}

export function getOllamaBaseUrl(): string {
  return process.env.OLLAMA_URL || "http://localhost:11434";
}

/**
 * Ask Ollama to immediately unload a model from memory.
 */
export async function unloadModel(model: string): Promise<boolean> {
  if (!model) return false;

  try {
    const res = await fetch(`${getOllamaBaseUrl()}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        prompt: "",
        stream: false,
        keep_alive: 0,
      }),
    });

    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Unload all currently running models from Ollama memory.
 */
export async function unloadAllRunningModels(): Promise<string[]> {
  try {
    const psRes = await fetch(`${getOllamaBaseUrl()}/api/ps`, {
      method: "GET",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
    });

    if (!psRes.ok) return [];

    const data = await psRes.json();
    const modelNames: string[] = (data.models || [])
      .map((m: { name?: string }) => m.name)
      .filter((name: string | undefined): name is string => Boolean(name));

    if (!modelNames.length) return [];

    await Promise.all(modelNames.map((name) => unloadModel(name)));
    return modelNames;
  } catch {
    return [];
  }
}