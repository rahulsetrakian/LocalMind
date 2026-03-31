/**
 * Tool registry — defines tools available to the agentic loop
 * and slash commands.
 */
import { z } from "zod";

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: z.ZodObject<z.ZodRawShape>;
}

// ── Calculate ───────────────────────────────────────────────────

export const calculateTool: ToolDefinition = {
  name: "calculate",
  description:
    "Evaluate a mathematical expression. Supports arithmetic, trigonometry, units, matrices, and more. Example: 'sqrt(144) + 2^10'",
  parameters: z.object({
    expression: z.string().describe("The math expression to evaluate"),
  }),
};

// ── Search ──────────────────────────────────────────────────────

export const searchTool: ToolDefinition = {
  name: "search",
  description:
    "Search the web and return relevant results with title, snippet, and URL.",
  parameters: z.object({
    query: z.string().describe("The search query"),
  }),
};

// ── Memory tools ────────────────────────────────────────────────

export const rememberTool: ToolDefinition = {
  name: "remember",
  description: "Store a key-value pair in persistent memory.",
  parameters: z.object({
    key: z.string().describe("The memory key"),
    value: z.string().describe("The value to store"),
  }),
};

export const recallTool: ToolDefinition = {
  name: "recall",
  description: "Retrieve a value from persistent memory by key.",
  parameters: z.object({
    key: z.string().describe("The memory key to recall"),
  }),
};

export const listMemoryTool: ToolDefinition = {
  name: "list_memory",
  description: "List all stored memory entries.",
  parameters: z.object({}),
};

// ── Registry ────────────────────────────────────────────────────

export const TOOL_REGISTRY: Record<string, ToolDefinition> = {
  calculate: calculateTool,
  search: searchTool,
  remember: rememberTool,
  recall: recallTool,
  list_memory: listMemoryTool,
};
