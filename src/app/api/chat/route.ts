import { createOllama } from 'ollama-ai-provider';
import { streamText, generateText, convertToCoreMessages, UserContent, createDataStreamResponse, formatDataStreamPart } from 'ai';
import { orchestrate, backgroundEvaluate, type AgentMode } from '@/lib/orchestrator';
import { unloadAllRunningModels } from '@/lib/model-helper';
import { saveModelTelemetry, getModelRoutingPolicy } from '@/lib/db';
import { validateOutput, buildRetryInstruction } from '@/lib/output-validator';

export const dynamic = "force-dynamic";

function composeAbortSignal(
  requestSignal: AbortSignal | undefined,
  timeoutMs: number
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!requestSignal) return timeoutSignal;
  return AbortSignal.any([requestSignal, timeoutSignal]);
}

function isCodeSpecializedModel(modelName: string): boolean {
  return /ds-code|codestral|coder/i.test(modelName);
}

function isWeakSynthesisModel(modelName: string): boolean {
  return /deepscaler|deepseek-r1:1\.5b|smollm|lfm.*thinking/i.test(modelName);
}

async function discoverModelNames(ollamaUrl?: string): Promise<string[]> {
  if (!ollamaUrl) return [];
  try {
    const res = await fetch(`${ollamaUrl}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.models || []).map((m: { name: string }) => m.name);
  } catch {
    return [];
  }
}

function buildSynthesisCandidates(
  discovered: string[],
  preferred: string,
  selectedModel: string,
  mode: AgentMode,
  policy: { preferredModels: string[]; blockedModels: string[] }
): string[] {
  const priorityPatterns = [
    /llama3/i,
    /gemma3/i,
    /qwen2\.5|qwen2(?!.*vl)/i,
    /phi4.*mini/i,
    /nemotron/i,
  ];

  const unblocked = discovered.filter((m) => !policy.blockedModels.includes(m));

  const strongNonCode = unblocked.filter(
    (m) => !isCodeSpecializedModel(m) && !isWeakSynthesisModel(m)
  );

  const rankedStrong = strongNonCode.sort((a, b) => {
    const ai = priorityPatterns.findIndex((re) => re.test(a));
    const bi = priorityPatterns.findIndex((re) => re.test(b));
    const ar = ai === -1 ? 99 : ai;
    const br = bi === -1 ? 99 : bi;
    return ar - br;
  });

  const preferredFirst = policy.preferredModels.filter((m) => unblocked.includes(m));

  const pool =
    mode === 'code'
      ? [preferred, selectedModel, ...preferredFirst, ...unblocked]
      : [preferred, selectedModel, ...preferredFirst, ...rankedStrong, ...strongNonCode];

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const model of pool) {
    if (!model || seen.has(model)) continue;
    seen.add(model);
    deduped.push(model);
  }
  return deduped.slice(0, 4);
}

function mergeStaticAssistantText(
  dataStream: { merge: (stream: ReadableStream<any>) => void },
  text: string
): void {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(formatDataStreamPart('text', text));
      controller.enqueue(formatDataStreamPart('finish_step', { isContinued: false, finishReason: 'stop' }));
      controller.enqueue(formatDataStreamPart('finish_message', { finishReason: 'stop' }));
      controller.close();
    },
  });
  dataStream.merge(stream);
}

function isStrictResearchRequest(query: string): boolean {
  const q = query.toLowerCase();
  return (
    /2024|2025|2026/.test(q) ||
    q.includes('last 12-18 months') ||
    q.includes('last 12–18 months') ||
    q.includes('named incidents') ||
    q.includes('do not include incidents before 2024') ||
    q.includes('insufficient verified data')
  );
}

function extractMinimumIncidents(query: string): number {
  const m = query.match(/at least\s+(\d+)\s+(?:real,\s*)?(?:named\s+)?incidents?/i);
  const n = m ? Number(m[1]) : 2;
  if (!Number.isFinite(n) || n <= 0) return 2;
  return Math.min(Math.max(n, 1), 8);
}

function buildDeterministicStrictAnswerFromPrompt(systemPrompt: string, minIncidents: number): string | null {
  const marker = '### Strict Incident Candidates (deterministic extraction)';
  const idx = systemPrompt.indexOf(marker);
  if (idx === -1) return null;

  const block = systemPrompt.slice(idx + marker.length, idx + marker.length + 5000);
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^\d+\.\s+/i.test(l));

  const parsed = lines
    .map((line) => {
      const m = line.match(/^\d+\.\s+(.+?)\s+\((2024|2025|2026)\)\s*\|\s*target:\s*(.+?)\s*\|\s*mechanism:\s*(.+?)\s*\|\s*source:\s*(.+)$/i);
      if (!m) return null;
      return {
        name: m[1].trim(),
        year: m[2].trim(),
        target: m[3].trim(),
        mechanism: m[4].trim(),
        source: m[5].trim(),
      };
    })
    .filter((x): x is { name: string; year: string; target: string; mechanism: string; source: string } => Boolean(x));

  if (parsed.length < minIncidents) return null;

  const selected = parsed.slice(0, minIncidents);
  const sections = selected
    .map(
      (c, i) => `${i + 1}. ${c.name}\nYear: ${c.year}\nAffected organization/target: ${c.target}\nMechanism: ${c.mechanism}\nSource: ${c.source}`
    )
    .join('\n\n');

  return `Verified AI/security incidents from 2024+\n\n${sections}`;
}

export async function POST(req: Request) {
  const reqBody = await req.json();
  const {
    messages,
    selectedModel,
    data: parsedData,
    systemPrompt,
    searchEnabled,
    chatId,
    agentMode,
  } = reqBody;

  const ollamaUrl = process.env.OLLAMA_URL;
  const ollama = createOllama({ baseURL: ollamaUrl + "/api" });

  const initialMessages = messages.slice(0, -1);
  const currentMessage = messages[messages.length - 1];

  let cleanedOnAbort = false;
  req.signal.addEventListener('abort', () => {
    if (cleanedOnAbort) return;
    cleanedOnAbort = true;
    void unloadAllRunningModels();
  });

  // ── Normal Mode: fast, simple, zero overhead ──────────────
  if (!agentMode || agentMode === 'normal') {
    return createDataStreamResponse({
      execute: async (dataStream) => {
        let finalSystemPrompt = systemPrompt || '';

        // Only search if the user explicitly toggled search on
        if (searchEnabled && currentMessage.content?.trim().length > 5) {
          try {
            const baseUrl =
              process.env.NEXTAUTH_URL ||
              process.env.VERCEL_URL ||
              'http://localhost:3000';
            const res = await fetch(`${baseUrl}/api/tools/search`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ query: currentMessage.content }),
              signal: AbortSignal.timeout(10_000),
            });
            if (res.ok) {
              const data = await res.json();
              if (data.results?.length) {
                const formatted = data.results
                  .map(
                    (r: { title: string; snippet: string; link: string }, i: number) =>
                      `${i + 1}. **${r.title}**\n   ${r.snippet}\n   Source: ${r.link}`
                  )
                  .join('\n\n');
                finalSystemPrompt += `\n\n### Web Search Results:\n\n${formatted}\n\n---\nUsing these results where relevant:`;
              }
            }
          } catch {
            // Search failure is non-critical for Normal mode
          }
        }

        // Build message content
        const messageContent: UserContent = [
          { type: 'text', text: currentMessage.content },
        ];

        parsedData?.images?.forEach((imageUrl: string) => {
          const image = new URL(imageUrl);
          messageContent.push({ type: 'image', image });
        });

        const result = streamText({
          model: ollama(selectedModel),
          system: finalSystemPrompt || undefined,
          abortSignal: req.signal,
          messages: [
            ...convertToCoreMessages(initialMessages),
            { role: 'user', content: messageContent },
          ],
        });

        await result.mergeIntoDataStream(dataStream);
      },
    });
  }

  // ── Advanced Modes: Research / Code / Agent ────────────────
  // Delegate entirely to the Orchestrator pipeline
  const mode = agentMode as AgentMode;

  return createDataStreamResponse({
    execute: async (dataStream) => {
      // Run the full orchestration pipeline (decompose → execute → verify)
      const { enrichedSystemPrompt, trace, synthesisModel } = await orchestrate(
        {
          mode,
          messages,
          currentMessage,
          selectedModel,
          systemPrompt: systemPrompt || '',
          searchEnabled,
          chatId,
          images: parsedData?.images,
          requestSignal: req.signal,
        },
        dataStream
      );

      const strictRejected = trace.qualityGate === 'rejected';
      const repairedSystemPrompt = strictRejected
        ? `${enrichedSystemPrompt}\n\n### Final Repair Instruction\nThe verifier rejected the draft evidence quality. You MUST either:\n1) Provide a fully compliant report with named incidents from 2024-2026 and source URLs for claims, OR\n2) Output EXACTLY: INSUFFICIENT VERIFIED DATA\nHard rules:\n- Do NOT include incidents before 2024.\n- Do NOT mention model knowledge cutoffs/training dates.\n- Do NOT introduce incidents absent from pre-computed evidence context.\nDo not produce partial compliance.`
        : enrichedSystemPrompt;

      // Build message content
      const messageContent: UserContent = [
        { type: 'text', text: currentMessage.content },
      ];

      parsedData?.images?.forEach((imageUrl: string) => {
        const image = new URL(imageUrl);
        messageContent.push({ type: 'image', image });
      });

      const synthesisStart = Date.now();
      const strictRequested = isStrictResearchRequest(currentMessage.content);
      const strictMinIncidents = extractMinimumIncidents(currentMessage.content);

      const discoveredModels = await discoverModelNames(ollamaUrl);
      const synthesisPolicy = getModelRoutingPolicy(mode, 'synthesis');
      const candidates = buildSynthesisCandidates(
        discoveredModels,
        synthesisModel,
        selectedModel,
        mode,
        synthesisPolicy
      );

      let synthesisSucceeded = false;
      let synthesisUsedModel = synthesisModel;
      let synthesisError = '';
      const strictFailFast = trace.qualityGate === 'rejected';
      const synthesisAttemptTimeoutMs = strictFailFast ? 60_000 : 90_000;
      let synthesisValidationFailures = 0;
      let synthesisPrompt = repairedSystemPrompt;

      for (let i = 0; i < candidates.length; i += 1) {
        const candidate = candidates[i];
        try {
          if (i > 0) {
            dataStream.writeMessageAnnotation({
              type: 'plan',
              message: `Primary synthesis failed. Retrying with fallback model: ${candidate}`,
              step: 'synthesis',
              model: candidate,
            });
          }

          // Preflight validation pass before streaming output to the user.
          const draft = await generateText({
            model: ollama(candidate),
            system: synthesisPrompt || undefined,
            abortSignal: composeAbortSignal(req.signal, Math.min(45_000, synthesisAttemptTimeoutMs)),
            maxTokens: strictFailFast ? 1200 : 1600,
            temperature: strictFailFast ? 0 : 0.1,
            messages: [
              ...convertToCoreMessages(initialMessages),
              { role: 'user', content: messageContent },
            ],
          });

          const validation = validateOutput({
            text: draft.text,
            mode,
            taskType: 'synthesis',
            requireRecentYear: strictRequested || strictFailFast || mode === 'research',
            minYear: 2024,
            enforceNamedEntities: strictRequested || strictFailFast || mode === 'research',
            minIncidentCount: strictRequested ? 2 : 0,
            requireTargetInfo: strictRequested,
            forbidCutoffDisclaimers: strictRequested || strictFailFast,
            enforceExactInsufficientToken: strictRequested || strictFailFast,
          });

          if (!validation.valid) {
            synthesisValidationFailures += 1;
            synthesisError = `Synthesis validation failed: ${validation.reasons.join(' | ')}`;

            dataStream.writeMessageAnnotation({
              type: 'plan',
              message: `validateOutput(): retrying synthesis (${synthesisValidationFailures}/2)`,
              step: 'synthesis',
              model: candidate,
            });

            if (synthesisValidationFailures >= 2) {
              const deterministic = buildDeterministicStrictAnswerFromPrompt(
                repairedSystemPrompt,
                strictMinIncidents
              );
              mergeStaticAssistantText(
                dataStream,
                deterministic || 'INSUFFICIENT VERIFIED DATA'
              );
              synthesisSucceeded = true;
              synthesisUsedModel = candidate;
              dataStream.writeMessageAnnotation({
                type: 'done',
                message: deterministic
                  ? 'Validation failed twice. Returned deterministic strict candidate answer.'
                  : 'Validation failed twice. Returned fail-closed response.',
                step: 'synthesis',
                model: candidate,
                durationMs: Date.now() - synthesisStart,
              });
              break;
            }

            synthesisPrompt = `${repairedSystemPrompt}\n\n${buildRetryInstruction(validation, synthesisValidationFailures, 2, 2024)}`;
            continue;
          }

          if (strictRequested || strictFailFast) {
            // Lock strict-mode output to validated draft to avoid drift in a second generation pass.
            mergeStaticAssistantText(dataStream, draft.text.trim() || 'INSUFFICIENT VERIFIED DATA');
          } else {
            const result = streamText({
              model: ollama(candidate),
              system: synthesisPrompt || undefined,
              abortSignal: composeAbortSignal(req.signal, synthesisAttemptTimeoutMs),
              maxTokens: strictFailFast ? 1800 : 2400,
              temperature: strictFailFast ? 0 : 0.2,
              messages: [
                ...convertToCoreMessages(initialMessages),
                { role: 'user', content: messageContent },
              ],
            });

            await result.mergeIntoDataStream(dataStream);
          }
          synthesisSucceeded = true;
          synthesisUsedModel = candidate;
          dataStream.writeMessageAnnotation({
            type: 'done',
            message: 'Final response generated successfully.',
            step: 'synthesis',
            model: candidate,
            durationMs: Date.now() - synthesisStart,
          });
          break;
        } catch (err) {
          synthesisError = err instanceof Error ? err.message : 'unknown synthesis error';
          continue;
        }
      }

      saveModelTelemetry({
        mode,
        step: 'synthesis',
        model: synthesisUsedModel,
        durationMs: Date.now() - synthesisStart,
        success: synthesisSucceeded,
        qualityScore: trace.verified ? 0.95 : (synthesisSucceeded ? 0.75 : 0.2),
      });

      if (!synthesisSucceeded) {
        const strictRequested = isStrictResearchRequest(currentMessage.content);
        mergeStaticAssistantText(
          dataStream,
          strictRequested
            ? 'INSUFFICIENT VERIFIED DATA'
            : 'I could not generate a final response due to synthesis failure. Please retry.'
        );

        dataStream.writeMessageAnnotation({
          type: 'done',
          message: `Synthesis failed across fallback models: ${synthesisError}`,
          step: 'synthesis',
          model: synthesisUsedModel,
        });
        if (strictFailFast) {
          dataStream.writeMessageAnnotation({
            type: 'done',
            message: 'Strict mode fallback: insufficient verified data or synthesis unavailable.',
            step: 'synthesis',
            model: synthesisUsedModel,
          });
        }
        return;
      }

      // Fire-and-forget background evaluation (non-blocking, wrapped in catch)
      // We use the trace to determine if this is worth evaluating
      if (trace.subtasks.length > 0 || mode !== 'agent') {
        backgroundEvaluate(
          mode,
          selectedModel,
          chatId,
          currentMessage.content,
          `[Orchestrated ${mode} response with ${trace.subtasks.length} subtasks in ${trace.totalDurationMs}ms]`,
          {
            qualityGate: trace.qualityGate,
            qualityGateReason: trace.qualityGateReason,
            synthesisSucceeded,
            verified: trace.verified,
          }
        ).catch(() => {
          // Silently ignore — evaluation is best-effort
        });
      }
    },
  });
}
