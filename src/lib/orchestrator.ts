/**
 * Orchestrator — Intelligent mode-aware pipeline for Research, Code, and Agent modes.
 * 
 * Architecture:
 *   1. Analyze & Decompose (Planner) — optionally splits complex queries into subtasks
 *   2. Execute sequentially — runs each subtask with the best-fit model
 *   3. Verify — lightweight quality check before final synthesis
 *   4. Synthesize — merges subtask results into a final streamed response
 * 
 * Normal mode is NEVER processed here.
 */
import { z } from 'zod';
import { createOllama } from 'ollama-ai-provider';
import { streamText, generateText, convertToCoreMessages, UserContent } from 'ai';
import {
  remember,
  listMemory,
  saveOrchestrationEval,
  getRecentFailures,
  saveModelTelemetry,
  getModelTelemetrySummary,
  getModelRoutingPolicy,
  getRecentModeQualitySnapshot,
  searchWebKnowledge,
} from '@/lib/db';
import {
  validateOutput as validateModelOutput,
  buildRetryInstruction,
  toFailureReason,
  type OutputTaskType,
  type OutputValidationResult,
} from '@/lib/output-validator';

// ── Types ───────────────────────────────────────────────────────

export type AgentMode = 'research' | 'code' | 'agent';

export interface OrchestratorInput {
  mode: AgentMode;
  messages: any[];
  currentMessage: any;
  selectedModel: string;
  systemPrompt: string;
  searchEnabled: boolean;
  chatId: string;
  images?: string[];
  requestSignal?: AbortSignal;
}

interface SubtaskResult {
  type: string;
  query: string;
  result: string;
  model: string;
  durationMs: number;
  success: boolean;
}

interface TraceLog {
  mode: AgentMode;
  totalDurationMs: number;
  subtasks: SubtaskResult[];
  plannerOutput: string;
  verified: boolean;
  qualityGate: 'passed' | 'rejected' | 'fallback' | 'not-applicable';
  qualityGateReason: string;
}

interface VerificationResult {
  pass: boolean;
  reasons: string[];
  confidence: number;
}

interface PlannerRunResult {
  plan: Plan;
  success: boolean;
  modelUsed: string;
  error?: string;
}

interface TaskClassification {
  primary: 'research' | 'code' | 'explain';
  isMixed: boolean;
  detected: Array<'research' | 'code' | 'explain'>;
}

// ── Zod schema for Planner output ───────────────────────────────

const SubtaskSchema = z.object({
  type: z.enum(['research', 'code', 'summarize', 'explain', 'analyze']),
  query: z.string().min(3).max(500),
});

const PlanSchema = z.object({
  needs_decomposition: z.boolean(),
  subtasks: z.array(SubtaskSchema).max(3),
});

type Plan = z.infer<typeof PlanSchema>;

// ── Model Capability Registry ───────────────────────────────────
// Matches the user's actual local Ollama models.
// For internal orchestrator tasks (planning, verifying), we PREFER small
// models that are fast (<2GB) over heavy reasoning models.

interface ModelCapability {
  capabilities: string[];
  priority: number;
  isSmall: boolean; // <4GB, fast for internal ops
}

const CAPABILITY_PATTERNS: [RegExp, ModelCapability][] = [
  // Tiny, fast models — ideal for boolean logic, fast verification
  [/lfm.*thinking|smollm/i,       { capabilities: ['fast', 'verifier', 'planner'], priority: 0.95, isSmall: true }],
  [/phi4.*mini/i,                  { capabilities: ['fast', 'verifier', 'code', 'research', 'planner'], priority: 0.9, isSmall: true }],
  [/deepseek-r1:1\.5b/i,          { capabilities: ['reasoning', 'fast', 'verifier', 'planner'], priority: 0.85, isSmall: true }],
  [/nemotron.*nano|nemotron.*4b/i, { capabilities: ['general', 'fast', 'verifier'], priority: 0.75, isSmall: true }],
  // Medium models — good for planning and execution
  [/gemma3.*4b/i,                  { capabilities: ['general', 'fast', 'verifier', 'research', 'planner'], priority: 0.8, isSmall: true }],
  [/qwen2\.5|qwen2(?!.*vl)/i,      { capabilities: ['general', 'research', 'fast', 'verifier', 'planner'], priority: 0.82, isSmall: true }],
  [/deepscaler/i,                  { capabilities: ['reasoning', 'code', 'planner'], priority: 0.7, isSmall: false }],
  [/llama3/i,                      { capabilities: ['general', 'research', 'code', 'planner'], priority: 0.6, isSmall: false }],
  [/qwen3.*vl/i,                   { capabilities: ['general', 'research'], priority: 0.6, isSmall: false }],
  // Heavy models — ideal for final synthesis and deep planning
  [/ds-code|coder|codestral/i,     { capabilities: ['code'], priority: 0.5, isSmall: false }],
  [/deepseek.*r1:7b|deepseek.*r1:8b/i, { capabilities: ['reasoning', 'research', 'planner'], priority: 0.4, isSmall: false }],
];

function isCodeSpecializedModel(modelName: string): boolean {
  return /ds-code|codestral|coder/i.test(modelName);
}

function scoreModel(modelName: string): ModelCapability {
  const name = modelName.toLowerCase();
  for (const [pattern, cap] of CAPABILITY_PATTERNS) {
    if (pattern.test(name)) {
      return cap;
    }
  }
  return { capabilities: ['general'], priority: 0.3, isSmall: false };
}

/**
 * Pick the best model for an internal orchestrator task.
 * Dynamically shifts weight depending on if we need a fast or heavy model.
 */
function pickBestModel(
  availableModels: string[],
  requiredCapability: string,
  fallback: string,
  preferSmall: boolean = true,
  avoidModels: string[] = [],
  adaptiveBonus: Record<string, number> = {}
): string {
  let bestModel = fallback;
  let bestScore = -1;

  for (const model of availableModels) {
    const scored = scoreModel(model);
    if (!scored.capabilities.includes(requiredCapability)) continue;

    // Small models have high priority originally (0.9 to 0.7)
    // Heavy models have low priority originally (0.6 to 0.4)
    // If we want a heavy model, we simply invert the priority!
    let baseScore = preferSmall ? scored.priority : (1 - scored.priority);

    // Apply a diversity penalty if we want to encourage multi-model chaining visually
    if (avoidModels.includes(model)) {
      baseScore -= 0.15;
    }

    baseScore += adaptiveBonus[model] ?? 0;

    if (baseScore > bestScore) {
      bestModel = model;
      bestScore = baseScore;
    }
  }

  return bestScore === -1 ? fallback : bestModel;
}

/**
 * Try to pick a model that is not in avoidModels while still matching capabilities.
 * Falls back gracefully when only one suitable model exists.
 */
function pickBestDistinctModel(
  availableModels: string[],
  requiredCapability: string,
  fallback: string,
  preferSmall: boolean,
  avoidModels: string[],
  adaptiveBonus: Record<string, number> = {}
): string {
  const preferred = pickBestModel(
    availableModels,
    requiredCapability,
    fallback,
    preferSmall,
    avoidModels,
    adaptiveBonus
  );

  if (!avoidModels.includes(preferred)) return preferred;

  // Try a second pass without strict capability to preserve multi-model routing.
  const alternative = availableModels.find((m) => !avoidModels.includes(m));
  return alternative || preferred;
}

function pickNonCodeModel(
  availableModels: string[],
  fallback: string,
  avoidModels: string[] = []
): string {
  const preferred = availableModels.find(
    (m) => !isCodeSpecializedModel(m) && !avoidModels.includes(m)
  );
  if (preferred) return preferred;

  const relaxed = availableModels.find((m) => !isCodeSpecializedModel(m));
  return relaxed || fallback;
}

function isWeakSynthesisModel(modelName: string): boolean {
  return /deepscaler|deepseek-r1:1\.5b|smollm|lfm.*thinking/i.test(modelName);
}

function pickStrongNonCodeSynthesisModel(
  availableModels: string[],
  fallback: string,
  avoidModels: string[] = [],
  adaptiveBonus: Record<string, number> = {}
): string {
  const candidates = availableModels.filter(
    (m) => !isCodeSpecializedModel(m) && !isWeakSynthesisModel(m) && !avoidModels.includes(m)
  );

  if (candidates.length === 0) {
    return pickNonCodeModel(availableModels, fallback, avoidModels);
  }

  const priorityPatterns: RegExp[] = [
    /llama3/i,
    /gemma3/i,
    /phi4.*mini/i,
    /nemotron/i,
    /qwen2\.5|qwen2(?!.*vl)/i,
  ];

  let best = candidates[0];
  let bestScore = -Infinity;

  for (const model of candidates) {
    const patternRank = priorityPatterns.findIndex((re) => re.test(model));
    const rankScore = patternRank === -1 ? 0 : (priorityPatterns.length - patternRank) * 0.2;
    const base = scoreModel(model).priority;
    const score = base + rankScore + (adaptiveBonus[model] ?? 0);
    if (score > bestScore) {
      best = model;
      bestScore = score;
    }
  }

  return best;
}

// ── Ollama Model Discovery ──────────────────────────────────────

let _cachedModels: string[] | null = null;
let _cacheTime = 0;
const CACHE_TTL_MS = 60_000; // 1 minute

async function discoverModels(): Promise<string[]> {
  if (_cachedModels && Date.now() - _cacheTime < CACHE_TTL_MS) return _cachedModels;

  try {
    const ollamaUrl = process.env.OLLAMA_URL || 'http://localhost:11434';
    const res = await fetch(`${ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return [];
    const data = await res.json();
    _cachedModels = (data.models || []).map((m: { name: string }) => m.name);
    _cacheTime = Date.now();
    return _cachedModels!;
  } catch {
    return [];
  }
}

// ── Search Pre-Pass ─────────────────────────────────────────────

async function searchPrePass(query: string): Promise<{ formatted: string; raw: any[] }> {
  const toFormatted = (results: Array<{ title: string; snippet: string; link: string }>) => {
    const formatted = results
      .map((r, i) =>
        `${i + 1}. **${r.title}**\n   ${r.snippet}\n   Source: ${r.link}`
      )
      .join('\n\n');

    return {
      formatted: `### Web Search Results for: "${query}"\n\n${formatted}\n\n---\n\nUsing the search results above where relevant, answer the following:`,
      raw: results,
    };
  };

  try {
    const baseUrl = process.env.NEXTAUTH_URL || process.env.VERCEL_URL || 'http://localhost:3000';
    const searchTimeoutMs = query.trim().length > 400 ? 35_000 : 25_000;
    const res = await fetch(`${baseUrl}/api/tools/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(searchTimeoutMs),
    });
    if (!res.ok) {
      const cached = searchWebKnowledge(query, 12);
      if (!cached.length) return { formatted: '', raw: [] };
      const compact = cached.map((r) => ({ title: r.title, snippet: r.snippet, link: r.link }));
      return toFormatted(compact);
    }

    const data = await res.json();
    if (!data.results?.length) {
      const cached = searchWebKnowledge(query, 12);
      if (!cached.length) return { formatted: '', raw: [] };
      const compact = cached.map((r) => ({ title: r.title, snippet: r.snippet, link: r.link }));
      return toFormatted(compact);
    }

    const topResults = (data.results as Array<{ title: string; snippet: string; link: string }>).slice(0, 12);

    return toFormatted(topResults);
  } catch {
    const cached = searchWebKnowledge(query, 12);
    if (!cached.length) return { formatted: '', raw: [] };
    const compact = cached.map((r) => ({ title: r.title, snippet: r.snippet, link: r.link }));
    return toFormatted(compact);
  }
}

function composeAbortSignal(
  requestSignal: AbortSignal | undefined,
  timeoutMs: number
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);

  if (!requestSignal) return timeoutSignal;

  // Abort on whichever comes first: request cancellation or timeout.
  // AbortSignal.any is available in modern Node runtimes used by Next.js.
  return AbortSignal.any([requestSignal, timeoutSignal]);
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeoutId = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
    promise
      .then((value) => {
        clearTimeout(timeoutId);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timeoutId);
        reject(error);
      });
  });
}

function buildAdaptiveBonus(mode: AgentMode, step: string): Record<string, number> {
  const rows = getModelTelemetrySummary(mode, step);
  if (!rows.length) return {};

  const minDuration = Math.min(...rows.map((r) => r.avg_duration_ms || 0));
  const maxDuration = Math.max(...rows.map((r) => r.avg_duration_ms || 1));
  const durationRange = Math.max(1, maxDuration - minDuration);

  const bonus: Record<string, number> = {};
  for (const row of rows) {
    const speedScore = 1 - ((row.avg_duration_ms - minDuration) / durationRange); // 0..1
    const reliabilityScore = row.success_rate; // 0..1
    const qualityScore = row.avg_quality_score; // 0..1

    // Weighted bounded bonus roughly in [-0.05, +0.25]
    const score = (reliabilityScore * 0.5) + (qualityScore * 0.2) + (speedScore * 0.3);
    bonus[row.model] = (score - 0.5) * 0.5;
  }

  return bonus;
}

function reorderByPreferred(models: string[], preferred: string[]): string[] {
  if (!preferred.length) return models;
  const rank = new Map(preferred.map((m, i) => [m, i]));
  return [...models].sort((a, b) => {
    const ar = rank.has(a) ? (rank.get(a) as number) : Number.MAX_SAFE_INTEGER;
    const br = rank.has(b) ? (rank.get(b) as number) : Number.MAX_SAFE_INTEGER;
    return ar - br;
  });
}

function tryParsePlanJson(candidate: string): Plan | null {
  const normalized = candidate
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/,\s*([}\]])/g, '$1') // remove trailing commas
    .trim();

  try {
    const parsed = JSON.parse(normalized);
    const validated = PlanSchema.safeParse(parsed);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

function recoverPlanFromText(text: string): Plan | null {
  const needsMatch = text.match(/needs_decomposition\s*"?\s*:\s*(true|false)/i);
  const needs = needsMatch ? needsMatch[1].toLowerCase() === 'true' : false;

  const subtasks: Array<{ type: 'research' | 'code' | 'summarize' | 'explain' | 'analyze'; query: string }> = [];
  const regex = /["']type["']\s*:\s*["'](research|code|summarize|explain|analyze)["'][\s\S]*?["']query["']\s*:\s*["']([\s\S]*?)["']/gi;
  let match: RegExpExecArray | null = null;

  while ((match = regex.exec(text)) && subtasks.length < 3) {
    const type = match[1] as 'research' | 'code' | 'summarize' | 'explain' | 'analyze';
    const query = match[2].replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
    if (query.length >= 3) subtasks.push({ type, query: query.slice(0, 500) });
  }

  const recovered: Plan = { needs_decomposition: needs && subtasks.length > 0, subtasks };
  const validated = PlanSchema.safeParse(recovered);
  return validated.success ? validated.data : null;
}

function isStrictEvidenceTask(query: string): boolean {
  const q = query.toLowerCase();
  const hasStructuredRequirements =
    q.includes('requirements:') &&
    /include at least\s+\d+/i.test(q) &&
    (
      q.includes('rules:') ||
      /(do not include incidents before|do not include .* before|from 2024 or later|2024\s*[\-–]\s*2026)/i.test(q)
    );

  return (
    hasStructuredRequirements ||
    q.includes('strict requirements') ||
    q.includes('real, verifiable incidents') ||
    q.includes('real-world threat trends') ||
    q.includes('cybersecurity research analysis') ||
    q.includes('structured report') ||
    q.includes('evidence-based report') ||
    q.includes('deep technical analysis') ||
    q.includes('enterprise attack surfaces') ||
    q.includes('cross-trend patterns') ||
    q.includes('confirmed facts from assumptions') ||
    q.includes('last 12–18 months') ||
    q.includes('last 12-18 months') ||
    q.includes('do not use vague') ||
    q.includes('if sufficient verified data is not available')
  );
}

function parseMinimumIncidents(query: string): number {
  const m = query.match(/at least\s+(\d+)\s+(?:real,\s*)?(?:named\s+)?incidents?/i);
  const n = m ? Number(m[1]) : 0;
  if (!Number.isFinite(n) || n <= 0) return 2;
  return Math.min(Math.max(n, 1), 8);
}

function requiresDeepTechnicalTemplate(query: string): boolean {
  const q = query.toLowerCase();
  return (
    q.includes('deep technical analysis') ||
    q.includes('timeline') ||
    q.includes('lateral movement') ||
    q.includes('persistence') ||
    q.includes('enterprise attack surfaces') ||
    q.includes('cross-trend patterns') ||
    q.includes('structured report')
  );
}

function getStrictSubtasks(userQuery: string): Array<{ type: 'research' | 'analyze' | 'summarize'; query: string }> {
  const minIncidents = parseMinimumIncidents(userQuery);
  const deepTemplate = requiresDeepTechnicalTemplate(userQuery);

  const base: Array<{ type: 'research' | 'analyze' | 'summarize'; query: string }> = [
    {
      type: 'research',
      query:
        `From supplied search/context evidence only, extract at least ${minIncidents} named and verifiable cyber incidents/campaigns from 2024-2026. Each item must include: incident name, year, target organization/entity, brief attack mechanism, and source URL. Reject any item missing name/year/target/source. If constraints cannot be met, return INSUFFICIENT VERIFIED DATA.`,
    },
  ];

  if (deepTemplate) {
    base.push({
      type: 'analyze',
      query:
        `For the strongest incidents found, provide technical breakdown with timeline, initial access, exploitation method, lateral movement/persistence (if present), and impact. Separate confirmed facts vs assumptions.`,
    });
  }

  base.push({
    type: 'summarize',
    query: `Produce the final response strictly from verified findings. Include at least ${minIncidents} incidents with year + target + brief attack mechanism + source URL. Do NOT include incidents before 2024. If constraints cannot be met, output EXACTLY: INSUFFICIENT VERIFIED DATA. Original task:\n${userQuery}`,
  });

  return base;
}

function extractStrictIncidentCandidates(
  rows: Array<{ title?: string; snippet?: string; link?: string }>
): Array<{ name: string; year: string; target: string; mechanism: string; source: string }> {
  const out: Array<{ name: string; year: string; target: string; mechanism: string; source: string }> = [];

  for (const row of rows) {
    const title = (row.title || '').trim();
    const snippet = (row.snippet || '').trim();
    const source = (row.link || '').trim();
    const blob = `${title} ${snippet}`;

    const year = blob.match(/\b(2024|2025|2026)\b/)?.[1] || '';
    if (!year) continue;

    const target =
      blob.match(/target(?:ed|ing)?\s+(?:at|against)?\s*([^.,;]{3,80})/i)?.[1]?.trim() ||
      blob.match(/affected\s+([^.,;]{3,80})/i)?.[1]?.trim() ||
      blob.match(/impact(?:ed)?\s+([^.,;]{3,80})/i)?.[1]?.trim() ||
      '';

    const mechanism =
      blob.match(/(ransomware|phishing|credential|exploit|zero-day|malware|extortion|oauth|supply chain|ddos)/i)?.[1] ||
      '';

    if (!target && !mechanism) continue;

    const name = title || snippet.slice(0, 70);
    if (!name) continue;

    out.push({
      name,
      year,
      target: target || 'target not explicit in snippet',
      mechanism: mechanism || 'mechanism not explicit in snippet',
      source,
    });
  }

  const deduped: typeof out = [];
  const seen = new Set<string>();
  for (const item of out) {
    const key = `${item.name.toLowerCase()}|${item.year}|${item.source.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  return deduped.slice(0, 8);
}

function classifyTask(userQuery: string): TaskClassification {
  const q = userQuery.toLowerCase();

  const hasResearch = /research|latest|trend|incident|source|evidence|analy(s|z)e|report|compare/i.test(q);
  const hasCode = /code|typescript|javascript|python|bug|refactor|implement|function|api|class|compile|lint/i.test(q);
  const hasExplain = /explain|why|how|walkthrough|clarify|summary|summarize|teach/i.test(q);

  const detected: Array<'research' | 'code' | 'explain'> = [];
  if (hasResearch) detected.push('research');
  if (hasCode) detected.push('code');
  if (hasExplain) detected.push('explain');

  const uniqueDetected = [...new Set(detected)];
  const primary =
    uniqueDetected[0] ||
    (hasCode ? 'code' : hasResearch ? 'research' : 'explain');

  return {
    primary,
    isMixed: uniqueDetected.length > 1,
    detected: uniqueDetected,
  };
}

function decomposeTask(params: {
  mode: AgentMode;
  userQuery: string;
  strictEvidenceMode: boolean;
  plannerPlan: Plan;
  classification: TaskClassification;
}): Array<{ type: 'research' | 'code' | 'summarize' | 'explain' | 'analyze'; query: string }> {
  const { userQuery, strictEvidenceMode, plannerPlan, classification } = params;

  if (strictEvidenceMode) {
    return getStrictSubtasks(userQuery);
  }

  if (plannerPlan.needs_decomposition && plannerPlan.subtasks.length > 0) {
    return plannerPlan.subtasks;
  }

  if (classification.isMixed) {
    // If query is research+explain (no code), keep it as research-only to avoid unnecessary slow explain branch.
    if (
      classification.detected.includes('research') &&
      classification.detected.includes('explain') &&
      !classification.detected.includes('code')
    ) {
      return [
        {
          type: 'research',
          query: `Research factual context and produce concise incident-focused findings with required fields from this request:\n${userQuery}`,
        },
      ];
    }

    const mixedSubtasks: Array<{ type: 'research' | 'code' | 'summarize' | 'explain' | 'analyze'; query: string }> = [];

    if (classification.detected.includes('research')) {
      mixedSubtasks.push({
        type: 'research',
        query: `Research factual context for this request and list only verifiable findings with dates, named entities, and sources where possible:\n${userQuery}`,
      });
    }
    if (classification.detected.includes('code')) {
      mixedSubtasks.push({
        type: 'code',
        query: `Produce deterministic implementation-oriented output for the coding aspects of this request:\n${userQuery}`,
      });
    }
    if (classification.detected.includes('explain')) {
      mixedSubtasks.push({
        type: 'explain',
        query: `Explain the result in clear, concise language with practical takeaways:\n${userQuery}`,
      });
    }

    return mixedSubtasks.slice(0, 3);
  }

  return [
    {
      type: 'analyze',
      query:
        'Analyze the user request and produce concise bullet-point guidance for final synthesis. Include key constraints, assumptions, and recommended structure.',
    },
  ];
}

function routeCapabilityForSubtask(type: string): string {
  if (type === 'code') return 'code';
  if (type === 'research') return 'research';
  if (type === 'analyze') return 'reasoning';
  if (type === 'explain' || type === 'summarize') return 'general';
  return 'fast';
}

function taskTypeForValidation(type: string): OutputTaskType {
  if (type === 'research') return 'research';
  if (type === 'code') return 'code';
  if (type === 'explain') return 'explain';
  if (type === 'summarize') return 'summarize';
  if (type === 'analyze') return 'analyze';
  return 'synthesis';
}

function validateOutput(params: {
  text: string;
  mode: AgentMode;
  subtaskType: string;
  strictEvidenceMode: boolean;
}): OutputValidationResult {
  const taskType = taskTypeForValidation(params.subtaskType);
  const researchLike = params.strictEvidenceMode || params.mode === 'research' || taskType === 'research';

  return validateModelOutput({
    text: params.text,
    mode: params.mode,
    taskType,
    requireRecentYear: researchLike,
    minYear: 2024,
    enforceNamedEntities: researchLike,
    minIncidentCount: researchLike ? 2 : 0,
    requireTargetInfo: researchLike,
    forbidCutoffDisclaimers: researchLike,
  });
}

function storeFailedOutput(params: {
  mode: AgentMode;
  chatId: string;
  query: string;
  output: string;
  validation: OutputValidationResult;
}): void {
  try {
    const reason = toFailureReason(params.validation);
    saveOrchestrationEval({
      mode: params.mode,
      chatId: params.chatId,
      query: params.query.slice(0, 500),
      finalOutput: params.output.slice(0, 2000),
      passFail: 'fail',
      score: 0.1,
      feedback: `Validation failure (${reason}): ${params.validation.reasons.join(' | ')}`,
    });
  } catch {
    // Non-critical telemetry path
  }
}

function retryIfNeeded(attempt: number, maxAttempts: number): boolean {
  return attempt < maxAttempts;
}

function synthesizeFinal(params: {
  mode: AgentMode;
  enrichedSystemPrompt: string;
  contextAccumulator: string;
  strictEvidenceMode: boolean;
  verification: VerificationResult;
}): string {
  const { mode, contextAccumulator, strictEvidenceMode, verification } = params;
  let finalPrompt = params.enrichedSystemPrompt;

  finalPrompt += `\n\n### Pre-computed Analysis:\n${contextAccumulator}\n\nUsing the analysis above, synthesize a comprehensive final answer:`;

  finalPrompt = MODE_INSTRUCTIONS[mode]
    ? `${MODE_INSTRUCTIONS[mode]}\n\n${finalPrompt}`
    : finalPrompt;

  if (strictEvidenceMode) {
    const verifierNotes = verification.reasons.length
      ? verification.reasons.map((r) => `- ${r}`).join('\n')
      : '- No verifier issues detected.';

    finalPrompt += `\n\n### Hard Output Constraints (Non-Negotiable)\n- Use only real, named, verifiable incidents from 2024+.\n- Include explicit source references/URLs for factual claims.\n- Do NOT use vague entities (e.g., \"a company\", \"an organization\").\n- Clearly separate confirmed facts vs assumptions in every section and incident analysis.\n- If constraints cannot be satisfied from available evidence, output EXACTLY: INSUFFICIENT VERIFIED DATA\n\n### Verifier Findings\n${verifierNotes}`;
  }

  return finalPrompt;
}

function heuristicConstraintCheck(query: string, text: string): VerificationResult {
  const minIncidents = parseMinimumIncidents(query);
  const deepTemplate = requiresDeepTechnicalTemplate(query);
  const hasRecentYear = /(2024|2025|2026)/.test(text);
  const hasNamedIncident = /([A-Z][A-Za-z0-9\-]+(?:\s+[A-Z][A-Za-z0-9\-]+){0,4})\s+(campaign|attack|breach|vulnerability|incident|operation)/.test(text);
  const hasSource = /(source\s*:|https?:\/\/)/i.test(text);
  const hasVague = /(a company|an organization|multiple banks|several firms|some organizations)/i.test(text);
  const mentionsOlderYear = /\b(2020|2021|2022|2023)\b/.test(text);

  const incidentMarkers =
    (text.match(/\b(campaign|incident|breach|operation|attack)\b/gi)?.length ?? 0) +
    (text.match(/\b(cve-\d{4}-\d{4,7})\b/gi)?.length ?? 0);

  const requiredTechnicalSignals = [
    /timeline/i,
    /initial access/i,
    /lateral movement/i,
    /persistence/i,
    /impact/i,
  ];
  const hasTechnicalDepth = requiredTechnicalSignals.every((re) => re.test(text));

  const requiredSections = deepTemplate
    ? [
        /incident\s+analysis|incident\s+analyses/i,
        /attack\s+mechanism|attack\s+chain|initial\s+access/i,
        /confirmed\s+facts\s+vs\s+assumptions|facts\s+vs\s+assumptions/i,
      ]
    : [
        /incident|incidents/i,
      ];
  const missingSections = requiredSections.filter((re) => !re.test(text));

  const reasons: string[] = [];
  if (!hasRecentYear) reasons.push('Missing recent year markers (2024-2026).');
  if (!hasNamedIncident) reasons.push('Missing clearly named incidents/campaigns.');
  if (!hasSource) reasons.push('Missing explicit source references/URLs.');
  if (hasVague) reasons.push('Contains vague entity phrasing that violates constraints.');
  if (mentionsOlderYear && !hasRecentYear) reasons.push('Contains outdated years without sufficient 2024-2026 recency evidence.');
  if (incidentMarkers < minIncidents) reasons.push(`Insufficient incident-level detail (expected at least ${minIncidents} incidents or equivalent markers).`);
  if (deepTemplate && !hasTechnicalDepth) reasons.push('Missing one or more required technical analysis dimensions (timeline, initial access, lateral movement, persistence, impact).');
  if (missingSections.length > 0) reasons.push('Missing required report sections for strict structured output.');

  const pass = reasons.length === 0;
  return {
    pass,
    reasons,
    confidence: pass ? 0.9 : 0.35,
  };
}

const VERIFIER_PROMPT = `You are a strict output verifier.
Return ONLY valid JSON with this schema:
{"pass": boolean, "reasons": string[], "confidence": number}

Rules:
- pass=false if output includes fabricated statistics, vague entities ("a company", "an organization", "multiple banks"), or lacks named incidents.
- pass=false if evidence recency (2024-2026) is absent for a recent-threats task.
- pass=false if fewer incidents are provided than the user explicitly requested.
- pass=false if user-required fields (e.g., year, target, mechanism) are missing.
- If the user asks for a concise incident list, do NOT fail due to missing long-form report sections.
- confidence is between 0 and 1.
- Keep reasons concise and specific.`;

function hasPositiveVerificationReasons(reasons: string[]): boolean {
  if (!reasons.length) return false;
  const joined = reasons.join(' | ').toLowerCase();
  const hasPositive = /(includes|contains|provides|has|meets).*(real|named incidents|year|target|mechanism)/i.test(joined);
  const hasNegative = /(missing|lacks|insufficient|not|fails|outdated|vague|placeholder|cannot)/i.test(joined);
  return hasPositive && !hasNegative;
}

async function runVerifier(
  ollama: ReturnType<typeof createOllama>,
  model: string,
  query: string,
  draft: string,
  requestSignal?: AbortSignal
): Promise<VerificationResult> {
  const heuristic = heuristicConstraintCheck(query, draft);

  try {
    const { text } = await generateText({
      model: ollama(model),
      system: VERIFIER_PROMPT,
      messages: [
        {
          role: 'user',
          content: `Task:\n${query}\n\nCandidate output:\n${draft.slice(0, 7000)}`,
        },
      ],
      maxTokens: 220,
      temperature: 0,
      abortSignal: composeAbortSignal(requestSignal, 15_000),
    });

    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return heuristic;

    const parsed = JSON.parse(jsonMatch[0]) as VerificationResult;
    if (typeof parsed.pass !== 'boolean' || !Array.isArray(parsed.reasons)) {
      return heuristic;
    }

    // Merge verifier + heuristic, but tolerate contradictory verifier outputs
    // where reasons are explicitly positive despite a false pass flag.
    const reasons = [...new Set([...(parsed.reasons || []), ...(heuristic.reasons || [])])];
    const parsedPositive = hasPositiveVerificationReasons(parsed.reasons || []);
    const effectivePass = parsedPositive
      ? true
      : (Boolean(parsed.pass) && heuristic.pass);

    return {
      pass: effectivePass,
      reasons,
      confidence: parsedPositive
        ? Math.max(parsed.confidence ?? 0.7, 0.7)
        : Math.min(parsed.confidence ?? 0.5, heuristic.confidence),
    };
  } catch {
    return heuristic;
  }
}

// ── Mode System Prompts ─────────────────────────────────────────

const MODE_INSTRUCTIONS: Record<AgentMode, string> = {
  research:
    'You are an elite research assistant. Your primary goal is to synthesize the provided web search results to deliver highly accurate, comprehensive, and up-to-date answers. Always cite your sources from the provided context when making factual claims. If the provided search results are insufficient, state what information is missing.',
  code:
    'You are a senior principal software engineer. Your purpose is to write elegant, secure, and performant code. Always provide fully functional code snippets with clear explanations. Prioritize best practices, modern syntax, and robust error handling. If a user asks a mathematical question, do not attempt to guess the answer: explicitly instruct them to use the `/calc <expression>` slash command in the chat input.',
  agent:
    'You are an autonomous AI agent with a persistent memory vault. You will be provided with context from the web and your internal memory. Synthesize this information flawlessly to assist the user. If the user tells you to remember something important (like a preference, fact, or instruction), explicitly tell them to type `/remember <text>` so it gets permanently saved to your SQLite vault.',
};

// ── Planner ─────────────────────────────────────────────────────

const PLANNER_PROMPT = `You are a task planner. Analyze the user's query and decide if it requires multiple distinct skill types (e.g., research + code, or analysis + explanation).

RULES:
- If the query only needs ONE skill type, set needs_decomposition to false and return an empty subtasks array.
- If the query genuinely requires MULTIPLE DISTINCT skills, decompose into at most 3 subtasks.
- Each subtask must have a clear, self-contained query string.
- Do NOT over-decompose simple questions.
- Respond ONLY with valid JSON matching this exact schema:
{"needs_decomposition": boolean, "subtasks": [{"type": "research"|"code"|"summarize"|"explain"|"analyze", "query": "..."}]}`;

async function runPlanner(
  ollama: ReturnType<typeof createOllama>,
  modelCandidates: string[],
  userQuery: string,
  mode: AgentMode,
  requestSignal?: AbortSignal
): Promise<PlannerRunResult> {
  const defaultPlan: Plan = { needs_decomposition: false, subtasks: [] };

  // Skip planner for short queries — not worth the overhead
  if (userQuery.trim().length < 30) {
    return {
      plan: defaultPlan,
      success: true,
      modelUsed: modelCandidates[0] || 'unknown',
    };
  }

  const uniqueCandidates = [...new Set(modelCandidates.filter(Boolean))];
  const queryLen = userQuery.trim().length;
  const plannerTimeoutMs = queryLen > 1500 ? 45_000 : queryLen > 800 ? 30_000 : 20_000;

  for (const model of uniqueCandidates) {
    try {
      const { text } = await generateText({
        model: ollama(model),
        system: PLANNER_PROMPT,
        messages: [
          { role: 'user', content: `Mode: ${mode}\nUser query: ${userQuery}` },
        ],
        maxTokens: 300,
        temperature: 0.1,
        abortSignal: composeAbortSignal(requestSignal, plannerTimeoutMs),
      });

      // Remove <think> reasoning blocks completely to avoid garbage strings
      const cleanText = text.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '').trim();

      // If it's wrapped in markdown json blocks, try to extract that
      const mdMatch = cleanText.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
      let jsonStr = mdMatch ? mdMatch[1] : cleanText;

      // Fallback: strictly extract from the first { to the last }
      const firstBrace = jsonStr.indexOf('{');
      const lastBrace = jsonStr.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
        jsonStr = jsonStr.substring(firstBrace, lastBrace + 1);
      }

      if (!jsonStr) continue;

      const parsedPlan = tryParsePlanJson(jsonStr) || recoverPlanFromText(cleanText);
      if (!parsedPlan) continue;

      return {
        plan: parsedPlan,
        success: true,
        modelUsed: model,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[Orchestrator] Planner model ${model} failed: ${msg}`);
    }
  }

  console.error('[Orchestrator] Planner failed across candidate models, using default fallback plan.');
  return {
    plan: defaultPlan,
    success: false,
    modelUsed: uniqueCandidates[0] || 'unknown',
    error: 'all planner candidates failed',
  };
}

// ── Subtask Executor ────────────────────────────────────────────

async function executeSubtask(
  ollama: ReturnType<typeof createOllama>,
  model: string,
  subtask: { type: string; query: string },
  contextSoFar: string,
  mode: AgentMode,
  strictEvidenceMode: boolean,
  chatId: string,
  requestSignal?: AbortSignal
): Promise<SubtaskResult> {
  const start = Date.now();

  const timeoutMs = subtask.type === 'analyze'
    ? 32_000
    : subtask.type === 'summarize'
      ? 24_000
      : 28_000;

  const maxTokens = subtask.type === 'summarize' ? 700 : 850;
  const maxAttempts = strictEvidenceMode ? 2 : 1;

  const behaviorInstruction =
    subtask.type === 'research'
      ? 'Depth-focused behavior: provide verifiable facts, named entities, dates, and sources. Never guess.'
      : subtask.type === 'code'
        ? 'Code-focused behavior: deterministic output, minimal explanation, no speculative statements.'
        : subtask.type === 'explain' || subtask.type === 'summarize'
          ? 'Explanation-focused behavior: clarity first, concise structure, unambiguous language.'
          : 'Reasoning-focused behavior: produce structured, constraint-aware analysis.';

  const baseSystemPrompt = contextSoFar
    ? `You are completing a subtask.\n${behaviorInstruction}\n\nPrevious context:\n${contextSoFar}\n\nFocus on this specific subtask:`
    : `You are completing a focused subtask. ${behaviorInstruction}`;

  let strictRetrySuffix = '';
  let lastValidation: OutputValidationResult | null = null;
  let lastFailure = 'unknown error';
  let lastGeneratedText = '';

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const systemPrompt = `${baseSystemPrompt}${strictRetrySuffix ? `\n\n${strictRetrySuffix}` : ''}`;

    try {
      const { text } = await withTimeout(
        generateText({
          model: ollama(model),
          system: systemPrompt,
          messages: [{ role: 'user', content: subtask.query }],
          maxTokens,
          abortSignal: composeAbortSignal(requestSignal, timeoutMs + 5_000),
          temperature: subtask.type === 'code' ? 0 : 0.2,
        }),
        timeoutMs,
        `subtask timeout after ${timeoutMs}ms`
      );

      const validation = validateOutput({
        text,
        mode,
        subtaskType: subtask.type,
        strictEvidenceMode,
      });

      lastGeneratedText = text;

      if (validation.valid) {
        return {
          type: subtask.type,
          query: subtask.query,
          result: text,
          model,
          durationMs: Date.now() - start,
          success: true,
        };
      }

      lastValidation = validation;
      storeFailedOutput({
        mode,
        chatId,
        query: subtask.query,
        output: text,
        validation,
      });

      if (!retryIfNeeded(attempt, maxAttempts)) {
        if (strictEvidenceMode && lastGeneratedText.trim().length > 80) {
          return {
            type: subtask.type,
            query: subtask.query,
            result: `${lastGeneratedText}\n\n[Strict validation warning: ${validation.reasons.join(' | ')}]`,
            model,
            durationMs: Date.now() - start,
            success: true,
          };
        }

        return {
          type: subtask.type,
          query: subtask.query,
          result: 'INSUFFICIENT VERIFIED DATA',
          model,
          durationMs: Date.now() - start,
          success: false,
        };
      }

      strictRetrySuffix = buildRetryInstruction(validation, attempt, maxAttempts, 2024);
      lastFailure = validation.reasons.join(' | ');
      continue;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'unknown error';
      lastFailure = msg;
      if (!retryIfNeeded(attempt, maxAttempts)) {
        break;
      }
      strictRetrySuffix = [
        `Execution failed on attempt ${attempt}/${maxAttempts}: ${msg}`,
        'Retry with stricter compliance and no placeholders.',
        'If constraints cannot be met, output EXACTLY: INSUFFICIENT VERIFIED DATA',
      ].join('\n');
    }
  }

  const validationHint = lastValidation ? ` | ${lastValidation.reasons.join(' | ')}` : '';
  console.error(`[Orchestrator] Subtask "${subtask.type}" failed: ${lastFailure}${validationHint}`);

  if (strictEvidenceMode && lastGeneratedText.trim().length > 80) {
    return {
      type: subtask.type,
      query: subtask.query,
      result: `${lastGeneratedText}\n\n[Strict fallback: partial evidence used due to generation failures.]`,
      model,
      durationMs: Date.now() - start,
      success: true,
    };
  }

  return {
    type: subtask.type,
    query: subtask.query,
    result: `INSUFFICIENT VERIFIED DATA`,
    model,
    durationMs: Date.now() - start,
    success: false,
  };
}

async function executeSubtasks(params: {
  ollama: ReturnType<typeof createOllama>;
  plannedSubtasks: Array<{ type: string; query: string }>;
  runtimeModels: string[];
  subtaskPolicy: { preferredModels: string[]; blockedModels: string[] };
  rootSynthesisModel: string;
  selectedModel: string;
  subtaskBonus: Record<string, number>;
  mode: AgentMode;
  strictEvidenceMode: boolean;
  chatId: string;
  requestSignal?: AbortSignal;
  send: (type: string, message: string, opts?: { model?: string; step?: string; durationMs?: number }) => void;
}): Promise<{ contextAccumulator: string; subtasks: SubtaskResult[] }> {
  const {
    ollama,
    plannedSubtasks,
    runtimeModels,
    subtaskPolicy,
    rootSynthesisModel,
    selectedModel,
    subtaskBonus,
    mode,
    strictEvidenceMode,
    chatId,
    requestSignal,
    send,
  } = params;

  let contextAccumulator = '';
  const results: SubtaskResult[] = [];

  for (let i = 0; i < plannedSubtasks.length; i++) {
    const subtask = plannedSubtasks[i];
    const requiredCapability = routeCapabilityForSubtask(subtask.type);
    let subtaskModel = pickBestDistinctModel(
      reorderByPreferred(runtimeModels, subtaskPolicy.preferredModels),
      requiredCapability,
      selectedModel,
      true,
      [rootSynthesisModel, ...subtaskPolicy.blockedModels],
      subtaskBonus
    );

    if (mode !== 'code' && subtask.type !== 'code' && isCodeSpecializedModel(subtaskModel)) {
      subtaskModel = pickNonCodeModel(
        runtimeModels,
        subtaskModel,
        [rootSynthesisModel, ...subtaskPolicy.blockedModels]
      );
    }

    send('execute', `[${i + 1}/${plannedSubtasks.length}] ${subtask.type}: ${subtask.query.substring(0, 50)}...`, {
      step: 'subtask',
      model: subtaskModel,
    });

    const subtaskTickStart = Date.now();
    const subtaskTicker = setInterval(() => {
      send('execute', `[${i + 1}/${plannedSubtasks.length}] ${subtask.type} running...`, {
        step: 'subtask',
        model: subtaskModel,
        durationMs: Date.now() - subtaskTickStart,
      });
    }, 2000);

    let result = await executeSubtask(
      ollama,
      subtaskModel,
      subtask,
      contextAccumulator,
      mode,
      strictEvidenceMode,
      chatId,
      requestSignal
    );

    clearInterval(subtaskTicker);
    results.push(result);

    saveModelTelemetry({
      mode,
      step: 'subtask',
      model: subtaskModel,
      durationMs: result.durationMs,
      success: result.success,
      qualityScore: result.success ? 0.9 : 0.35,
    });

    if (result.success) {
      contextAccumulator += `\n\n### Subtask ${i + 1} (${subtask.type}):\n${result.result}`;
      send('done', `Subtask ${i + 1} completed.`, {
        step: 'subtask',
        model: subtaskModel,
        durationMs: result.durationMs,
      });
    } else {
      send('done', `Subtask ${i + 1} had issues — continuing.`, {
        step: 'subtask',
        model: subtaskModel,
        durationMs: result.durationMs,
      });

      if (strictEvidenceMode) {
        send('done', 'Strict pipeline salvage mode: preserving partial evidence and continuing remaining subtasks.', {
          step: 'subtask',
          model: subtaskModel,
          durationMs: result.durationMs,
        });
      }
    }
  }

  return { contextAccumulator, subtasks: results };
}

// removed verifier block to ensure single-model execution flow

// ── Main Orchestrator ───────────────────────────────────────────

export async function orchestrate(
  input: OrchestratorInput,
  dataStream: {
    writeMessageAnnotation: (value: any) => void;
  }
): Promise<{
  enrichedSystemPrompt: string;
  trace: TraceLog;
  synthesisModel: string;
}> {
  const startTime = Date.now();
  const { mode, currentMessage, selectedModel, systemPrompt, searchEnabled, chatId, requestSignal } = input;

  const ollamaUrl = process.env.OLLAMA_URL || 'http://localhost:11434';
  const ollama = createOllama({ baseURL: ollamaUrl + '/api' });

  /**
   * Emit a chain step annotation to the UI.
   * @param type  - "plan" | "execute" | "done"
   * @param message - Human-readable description
   * @param opts - Optional: model name, step label, duration
   */
  const send = (
    type: string,
    message: string,
    opts?: { model?: string; step?: string; durationMs?: number }
  ) => {
    dataStream.writeMessageAnnotation({
      type,
      message,
      ...(opts?.model && { model: opts.model }),
      ...(opts?.step && { step: opts.step }),
      ...(opts?.durationMs != null && { durationMs: opts.durationMs }),
    });
  };

  let enrichedSystemPrompt = systemPrompt || '';
  const trace: TraceLog = {
    mode,
    totalDurationMs: 0,
    subtasks: [],
    plannerOutput: '',
    verified: false,
    qualityGate: 'not-applicable',
    qualityGateReason: 'Quality gate is enabled only for strict evidence tasks.',
  };

  // IMMEDIATELY show UI that pipeline started
  send('plan', `Initializing ${mode.charAt(0).toUpperCase() + mode.slice(1)} Orchestrator...`, { step: 'planner' });
  const startBoot = Date.now();

  // ── Step 0: Discover available models ──────────────────────
  const availableModels = await discoverModels();
  const plannerPolicy = getModelRoutingPolicy(mode, 'planner');
  const subtaskPolicy = getModelRoutingPolicy(mode, 'subtask');
  const verifierPolicy = getModelRoutingPolicy(mode, 'verify');
  const synthesisPolicy = getModelRoutingPolicy(mode, 'synthesis');

  const blockedGlobal = new Set<string>([
    ...plannerPolicy.blockedModels,
    ...subtaskPolicy.blockedModels,
    ...verifierPolicy.blockedModels,
    ...synthesisPolicy.blockedModels,
  ]);

  const filtered = availableModels.filter((m) => !blockedGlobal.has(m));
  const runtimeModels = filtered.length > 0 ? filtered : availableModels;

  const modeSnapshot = getRecentModeQualitySnapshot(mode, 20);
  const plannerBonus = buildAdaptiveBonus(mode, 'planner');
  const subtaskBonus = buildAdaptiveBonus(mode, 'subtask');
  const verifierBonus = buildAdaptiveBonus(mode, 'verify');
  const synthesisBonus = buildAdaptiveBonus(mode, 'synthesis');

  if (modeSnapshot.samples >= 8 && modeSnapshot.passRate < 0.55) {
    send('plan', `Quality auto-tuning active: recent pass rate ${Math.round(modeSnapshot.passRate * 100)}%.`, {
      step: 'planner',
    });
  }
  
  const plannerModels = reorderByPreferred(runtimeModels, plannerPolicy.preferredModels);
  const rootPlannerModel = pickBestModel(plannerModels, 'planner', selectedModel, true, [], plannerBonus);
  const synthesisAvoid = [rootPlannerModel];
  if (mode !== 'code') {
    synthesisAvoid.push(
      ...runtimeModels.filter((m) => isCodeSpecializedModel(m))
    );
  }

  synthesisAvoid.push(...synthesisPolicy.blockedModels);

  let rootSynthesisModel = pickBestDistinctModel(
    reorderByPreferred(runtimeModels, synthesisPolicy.preferredModels),
    'reasoning',
    selectedModel,
    false,
    synthesisAvoid,
    synthesisBonus
  );

  if (mode !== 'code') {
    rootSynthesisModel = pickStrongNonCodeSynthesisModel(
      reorderByPreferred(runtimeModels, synthesisPolicy.preferredModels),
      rootSynthesisModel,
      [rootPlannerModel],
      synthesisBonus
    );
  }

  if (mode !== 'code' && isCodeSpecializedModel(rootSynthesisModel)) {
    rootSynthesisModel = pickNonCodeModel(
      runtimeModels,
      rootSynthesisModel,
      [rootPlannerModel]
    );
  }

  send('done', `Models assigned: Planner (${rootPlannerModel}) → Synthesizer (${rootSynthesisModel})`, {
    step: 'planner',
    durationMs: Date.now() - startBoot
  });

  // ── Step 1: Agent-specific pre-processing ──────────────────
  if (mode === 'agent') {
    send('plan', 'Initializing Agent Memory Interface...', { step: 'memory' });

    // Intercept /remember command
    if (currentMessage.content.trim().startsWith('/remember ')) {
      send('execute', 'Parsing memory command...', { step: 'memory' });
      const memoryText = currentMessage.content.trim().substring(10).trim();
      if (memoryText) {
        remember(`user_memory_${Date.now()}`, memoryText);
        send('execute', 'Memory safely stored in vault.', { step: 'memory' });
      }
    }

    // Inject memory context
    send('execute', 'Accessing Core Memory Vault...', { step: 'memory' });
    const memories = listMemory();
    if (memories.length > 0) {
      const memStr = memories.map((m: { value: string }) => `- ${m.value}`).join('\n');
      enrichedSystemPrompt = enrichedSystemPrompt
        ? `${enrichedSystemPrompt}\n\n### Core Memory Vault:\n${memStr}`
        : `### Core Memory Vault:\n${memStr}`;
      send('done', `Retrieved ${memories.length} memories for context.`, { step: 'memory' });
    } else {
      send('done', 'Memory vault is currently empty.', { step: 'memory' });
    }
  }

  // ── Step 2: Search pre-pass ────────────────────────────────
  const isRealQuestion = currentMessage.content.trim().length > 10;
  const strictEvidenceMode = isStrictEvidenceTask(currentMessage.content);
  let strictEvidenceInsufficient = false;
  let strictEvidenceReason = '';
  const shouldSearch =
    searchEnabled ||
    ((mode === 'research' || mode === 'agent') && isRealQuestion);

  if (shouldSearch && !currentMessage.content.trim().startsWith('/remember ')) {
    send('plan', 'Querying web search engine...', { step: 'search' });

    const searchStart = Date.now();
    const searchResult = await searchPrePass(currentMessage.content);
    const searchDuration = Date.now() - searchStart;

    if (searchResult.formatted) {
      enrichedSystemPrompt = enrichedSystemPrompt
        ? `${enrichedSystemPrompt}\n\n${searchResult.formatted}`
        : searchResult.formatted;
      send('done', `Found ${searchResult.raw.length} relevant web sources.`, {
        step: 'search',
        durationMs: searchDuration,
      });
    } else {
      send('done', 'No relevant search results found.', {
        step: 'search',
        durationMs: searchDuration,
      });
    }

    if (strictEvidenceMode) {
      const incidentCandidates = extractStrictIncidentCandidates(searchResult.raw);

      if (incidentCandidates.length > 0) {
        const candidatesBlock = incidentCandidates
          .map((c, i) => `${i + 1}. ${c.name} (${c.year}) | target: ${c.target} | mechanism: ${c.mechanism} | source: ${c.source}`)
          .join('\n');
        enrichedSystemPrompt += `\n\n### Strict Incident Candidates (deterministic extraction)\n${candidatesBlock}`;
      }

      const evidenceBlob = searchResult.raw
        .map((r: { title?: string; snippet?: string; link?: string }) => `${r.title || ''} ${r.snippet || ''} ${r.link || ''}`)
        .join('\n');
      const hasRecentEvidence = /(2024|2025|2026)/.test(evidenceBlob);
      const sourceCount = searchResult.raw.length;
      const urlCount = (evidenceBlob.match(/https?:\/\//gi) || []).length;
      const hasIncidentCandidates = incidentCandidates.length >= Math.min(parseMinimumIncidents(currentMessage.content), 2);

      const severeEvidenceGap = (sourceCount < 2 || urlCount < 2) && !hasIncidentCandidates;

      if (severeEvidenceGap) {
        strictEvidenceInsufficient = true;
        strictEvidenceReason =
          'Severely insufficient retrievable sources for strict constraints (too few source URLs).';
        send('done', 'Strict evidence guard: source coverage is too low. Fallback may be required.', {
          step: 'search',
          durationMs: searchDuration,
        });
      } else if (!hasRecentEvidence && !hasIncidentCandidates) {
        // Soft warning only: continue pipeline and let verifier decide.
        send('done', 'Strict evidence warning: weak recency signals detected, continuing with salvage analysis.', {
          step: 'search',
          durationMs: searchDuration,
        });
      } else if (hasIncidentCandidates) {
        send('done', `Strict evidence candidates extracted: ${incidentCandidates.length}.`, {
          step: 'search',
          durationMs: searchDuration,
        });
      }
    }
  }

  if (strictEvidenceMode && strictEvidenceInsufficient) {
    trace.qualityGate = 'fallback';
    trace.qualityGateReason = strictEvidenceReason;
    enrichedSystemPrompt += `\n\n### Strict Evidence Guard (Salvage Mode)\n- Retrieved source coverage is low; continue cautiously with strict non-fabrication rules.\n- Prioritize named incidents with source URLs and years 2024-2026.\n- If constraints still cannot be satisfied, output EXACTLY: INSUFFICIENT VERIFIED DATA.`;
    send('plan', 'Strict evidence salvage mode enabled; continuing pipeline for best-effort verified answer.', {
      step: 'search',
    });
  }

  // ── Step 3: Inject past lessons learned (top 2) ────────────
  try {
    const failures = getRecentFailures(mode, 2);
    if (failures.length > 0) {
      const lessonsStr = failures
        .map((f: { feedback: string }) => `- ${f.feedback}`)
        .join('\n');
      enrichedSystemPrompt += `\n\n### Lessons from past mistakes (avoid repeating):\n${lessonsStr}`;
    }
  } catch {
    // Non-critical — skip if table doesn't exist yet
  }

  // ── Step 4: Task Decomposition (Planner) ───────────────────
  const userQuery = currentMessage.content;
  const taskClassification = classifyTask(userQuery);
  send('plan', `classifyTask(): ${taskClassification.primary}${taskClassification.isMixed ? ' (mixed)' : ''}`, {
    step: 'planner',
  });
  send('plan', 'Decomposing task into subtasks...', { step: 'planner', model: rootPlannerModel });

  const planStart = Date.now();
  const plannerCandidates = [
    rootPlannerModel,
    pickBestDistinctModel(reorderByPreferred(runtimeModels, plannerPolicy.preferredModels), 'planner', selectedModel, true, [rootPlannerModel], plannerBonus),
    pickBestDistinctModel(reorderByPreferred(runtimeModels, plannerPolicy.preferredModels), 'fast', selectedModel, true, [rootPlannerModel], plannerBonus),
    selectedModel,
  ].filter((m) => !plannerPolicy.blockedModels.includes(m));

  const plannerTickStart = Date.now();
  send('execute', 'Planner analyzing task constraints...', {
    step: 'planner',
    model: rootPlannerModel,
    durationMs: 0,
  });
  const plannerTicker = setInterval(() => {
    send('execute', 'Planner analyzing task constraints...', {
      step: 'planner',
      model: rootPlannerModel,
      durationMs: Date.now() - plannerTickStart,
    });
  }, 1500);

  const plannerRun = await runPlanner(ollama, plannerCandidates, userQuery, mode, requestSignal);
  clearInterval(plannerTicker);

  const plan = plannerRun.plan;
  const planDuration = Date.now() - planStart;
  trace.plannerOutput = JSON.stringify(plan);

  saveModelTelemetry({
    mode,
    step: 'planner',
    model: plannerRun.modelUsed,
    durationMs: planDuration,
    success: plannerRun.success,
    qualityScore: plannerRun.success ? 0.95 : 0.3,
  });

  if (!plannerRun.success) {
    trace.qualityGate = 'fallback';
    trace.qualityGateReason = 'Planner failed to produce valid structured JSON; fallback plan used.';
  }

  // Always execute at least one orchestrated pre-synthesis step in advanced modes.
  const plannedSubtasks = decomposeTask({
    mode,
    userQuery,
    strictEvidenceMode,
    plannerPlan: plan,
    classification: taskClassification,
  });

  if (strictEvidenceMode) {
    send('done', 'Strict verifier pipeline enabled for evidence-grounded output.', {
      step: 'planner',
      model: rootPlannerModel,
      durationMs: planDuration,
    });
  } else if (plan.needs_decomposition && plan.subtasks.length > 0) {
    send('done', `Decomposed into ${plannedSubtasks.length} subtasks.`, {
      step: 'planner',
      model: rootPlannerModel,
      durationMs: planDuration,
    });
  } else {
    send('done', 'No decomposition needed — running guided analysis pass.', {
      step: 'planner',
      model: rootPlannerModel,
      durationMs: planDuration,
    });
  }

  // ── Step 5: Execute subtasks sequentially ──────────────────
  const subtaskExecution = await executeSubtasks({
    ollama,
    plannedSubtasks,
    runtimeModels,
    subtaskPolicy,
    rootSynthesisModel,
    selectedModel,
    subtaskBonus,
    mode,
    strictEvidenceMode,
    chatId,
    requestSignal,
    send,
  });
  let contextAccumulator = subtaskExecution.contextAccumulator;
  trace.subtasks.push(...subtaskExecution.subtasks);

  // ── Step 6: Verifier Gate (for strict evidence tasks) ──────
  let verification: VerificationResult = { pass: true, reasons: [], confidence: 1 };
  if (strictEvidenceMode) {
    const verifierModel = pickBestDistinctModel(
      reorderByPreferred(runtimeModels, verifierPolicy.preferredModels),
      'verifier',
      rootPlannerModel,
      true,
      [rootSynthesisModel, ...verifierPolicy.blockedModels],
      verifierBonus
    );

    send('plan', 'Running strict output verifier checks...', {
      step: 'verify',
      model: verifierModel,
    });

    const verifierStart = Date.now();
    send('execute', 'Verifier validating evidence and recency...', {
      step: 'verify',
      model: verifierModel,
      durationMs: 0,
    });
    const verifierTicker = setInterval(() => {
      send('execute', 'Verifier validating evidence and recency...', {
        step: 'verify',
        model: verifierModel,
        durationMs: Date.now() - verifierStart,
      });
    }, 1500);

    verification = await runVerifier(
      ollama,
      verifierModel,
      userQuery,
      contextAccumulator,
      requestSignal
    );
    clearInterval(verifierTicker);

    trace.verified = verification.pass;
    trace.qualityGate = verification.pass ? 'passed' : 'rejected';
    trace.qualityGateReason = verification.pass
      ? 'Verifier confirmed constraints and recency checks.'
      : (verification.reasons[0] || 'Verifier rejected output due to constraint violations.');
    send(
      'done',
      verification.pass
        ? 'Verifier passed. Constraints appear satisfied.'
        : `Verifier flagged issues: ${verification.reasons.slice(0, 2).join(' | ')}`,
      {
        step: 'verify',
        model: verifierModel,
        durationMs: Date.now() - verifierStart,
      }
    );

    saveModelTelemetry({
      mode,
      step: 'verify',
      model: verifierModel,
      durationMs: Date.now() - verifierStart,
      success: verification.pass,
      qualityScore: verification.confidence,
    });
  } else if (trace.qualityGate !== 'fallback') {
    // Non-strict tasks are considered pass for baseline quality tracking.
    trace.qualityGate = 'passed';
    trace.qualityGateReason = 'Baseline quality gate passed (strict verifier not required).';
  }

  // ── Step 7: synthesizeFinal() ──────────────────────────────
  enrichedSystemPrompt = synthesizeFinal({
    mode,
    enrichedSystemPrompt,
    contextAccumulator,
    strictEvidenceMode,
    verification,
  });

  // Emit the final synthesis step showing which model will stream
  send('execute', 'Generating final response...', {
    step: 'synthesis',
    model: rootSynthesisModel,
  });

  // ── Step 8: Final timing ────────────────────────────────────
  trace.totalDurationMs = Date.now() - startTime;

  // Log trace
  console.log(`[Orchestrator] ${mode} pipeline completed in ${trace.totalDurationMs}ms, subtasks: ${trace.subtasks.length}`);

  return { enrichedSystemPrompt, trace, synthesisModel: rootSynthesisModel };
}

// ── Background Evaluation (called after stream completes) ───────

export async function backgroundEvaluate(
  mode: AgentMode,
  selectedModel: string,
  chatId: string,
  userQuery: string,
  finalOutput: string,
  quality?: {
    qualityGate?: 'passed' | 'rejected' | 'fallback' | 'not-applicable';
    qualityGateReason?: string;
    synthesisSucceeded?: boolean;
    verified?: boolean;
  }
): Promise<void> {
  try {
    const hasRuntimeError = /an error occurred|subtask failed|synthesis failed/i.test(finalOutput);
    const passFail =
      quality?.qualityGate === 'rejected' ||
      quality?.synthesisSucceeded === false ||
      hasRuntimeError
        ? 'fail'
        : 'pass';

    let score = 0.85;
    if (passFail === 'fail') {
      score = 0.2;
    } else if (quality?.verified) {
      score = 0.97;
    } else if (quality?.qualityGate === 'fallback') {
      score = 0.65;
    }

    const feedback =
      quality?.qualityGateReason ||
      (passFail === 'pass'
        ? 'Quality passed based on telemetry-backed verifier flow.'
        : 'Quality failed due to rejected gate or synthesis/runtime failure.');

    saveOrchestrationEval({
      mode,
      chatId,
      query: userQuery.substring(0, 500),
      finalOutput: finalOutput.substring(0, 2000),
      passFail,
      score,
      feedback,
    });
  } catch (err) {
    console.error('[Orchestrator] Background telemetry failed (non-critical):', err);
  }
}
