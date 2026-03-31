import { createOllama } from "ollama-ai-provider";
import { streamText, convertToCoreMessages, CoreMessage, tool } from "ai";
import { z } from "zod";
import { remember, recall, listMemory, logToolCall } from "@/lib/db";

export const dynamic = "force-dynamic";

const MAX_TOOL_ROUNDS = 10;

export async function POST(req: Request) {
  const { messages, selectedModel, systemPrompt, chatId, agentMode } =
    await req.json();

  const ollamaUrl = process.env.OLLAMA_URL;
  const ollama = createOllama({ baseURL: ollamaUrl + "/api" });

  // Build the tool set based on agent mode
  const tools: Record<string, any> = {};

  // Research mode gets search
  if (agentMode === "research" || agentMode === "agent") {
    tools.search = tool({
      description:
        "Search the web for current information. Use this when you need up-to-date facts or information you don't have.",
      parameters: z.object({
        query: z.string().describe("The search query"),
      }),
      execute: async ({ query }) => {
        const baseUrl =
          process.env.NEXTAUTH_URL ||
          process.env.VERCEL_URL ||
          "http://localhost:3000";
        const res = await fetch(`${baseUrl}/api/tools/search`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query }),
        });
        const data = await res.json();
        if (chatId) logToolCall(chatId, "search", query, JSON.stringify(data));
        return data;
      },
    });
  }

  // All agent modes get calculator
  tools.calculate = tool({
    description:
      "Evaluate a mathematical expression. Use this instead of doing arithmetic yourself.",
    parameters: z.object({
      expression: z
        .string()
        .describe("The math expression to evaluate, e.g. 'sqrt(144) + 2^10'"),
    }),
    execute: async ({ expression }) => {
      const baseUrl =
        process.env.NEXTAUTH_URL ||
        process.env.VERCEL_URL ||
        "http://localhost:3000";
      const res = await fetch(`${baseUrl}/api/tools/calculate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expression }),
      });
      const data = await res.json();
      if (chatId)
        logToolCall(chatId, "calculate", expression, JSON.stringify(data));
      return data;
    },
  });

  // Agent mode gets memory tools
  if (agentMode === "agent") {
    tools.remember = tool({
      description:
        "Store a key-value pair in persistent memory for later recall.",
      parameters: z.object({
        key: z.string().describe("The memory key"),
        value: z.string().describe("The value to store"),
      }),
      execute: async ({ key, value }) => {
        remember(key, value);
        if (chatId)
          logToolCall(
            chatId,
            "remember",
            JSON.stringify({ key, value }),
            "stored"
          );
        return { success: true, key, value };
      },
    });

    tools.recall = tool({
      description: "Retrieve a value from persistent memory by key.",
      parameters: z.object({
        key: z.string().describe("The memory key to recall"),
      }),
      execute: async ({ key }) => {
        const value = recall(key);
        if (chatId)
          logToolCall(chatId, "recall", key, value ?? "not found");
        return { key, value: value ?? null, found: value !== undefined };
      },
    });

    tools.list_memory = tool({
      description: "List all stored memory entries.",
      parameters: z.object({}),
      execute: async () => {
        const entries = listMemory();
        if (chatId)
          logToolCall(chatId, "list_memory", "", JSON.stringify(entries));
        return { entries };
      },
    });
  }

  // Build mode-specific system prompt
  let enhancedPrompt = systemPrompt || "";
  const modeInstructions: Record<string, string> = {
    research:
      "You are a research assistant. Use the search tool to find relevant information before answering. Search multiple times if needed to build a comprehensive answer.",
    code: "You are a coding assistant. Use the calculate tool for any arithmetic. Provide detailed code explanations.",
    agent:
      "You are an autonomous agent with access to web search, a calculator, and persistent memory. Use your tools proactively. Use remember/recall to persist important information across conversations.",
  };

  if (agentMode && modeInstructions[agentMode]) {
    enhancedPrompt = enhancedPrompt
      ? `${modeInstructions[agentMode]}\n\n${enhancedPrompt}`
      : modeInstructions[agentMode];
  }

  const result = streamText({
    model: ollama(selectedModel),
    system: enhancedPrompt || undefined,
    messages: convertToCoreMessages(messages),
    tools,
    maxSteps: MAX_TOOL_ROUNDS,
    abortSignal: req.signal,
  });

  return result.toDataStreamResponse();
}
