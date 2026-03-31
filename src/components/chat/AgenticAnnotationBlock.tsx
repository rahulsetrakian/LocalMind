"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Check,
  Loader2,
  ChevronDown,
  ChevronRight,
  Search,
  Brain,
  Cpu,
  Zap,
  Database,
  Shield,
  Workflow,
} from "lucide-react";
import { cn } from "@/lib/utils";

// ── Types ───────────────────────────────────────────────────────

export interface ChainStep {
  type: "plan" | "execute" | "done" | "model_route" | "verify";
  message: string;
  model?: string;   // which model is handling this step
  step?: string;    // step label: "search", "memory", "planner", "subtask", "verify", "synthesis"
  durationMs?: number;
}

interface Props {
  annotations?: any[];
}

function normalizeMessage(message: string): string {
  // Drop dynamic elapsed times from keys so periodic updates collapse into one row.
  return message.replace(/\b\d+ms\b/g, "").replace(/\s+/g, " ").trim();
}

function compressAnnotations(items: ChainStep[]): ChainStep[] {
  const result: ChainStep[] = [];
  const runningIndexByKey = new Map<string, number>();
  const latestIndexByStep = new Map<string, number>();

  for (const annotation of items) {
    const normalized = normalizeMessage(annotation.message);
    const key = `${annotation.step || "unknown"}|${annotation.model || ""}|${normalized}`;
    const isRunningTick = annotation.type === "execute" && /running|analyzing|validating/i.test(normalized);
    const stepKey = annotation.step || "unknown";

    if (annotation.type === "done" && latestIndexByStep.has(stepKey)) {
      const idx = latestIndexByStep.get(stepKey)!;
      result[idx] = annotation;
      for (const existingKey of Array.from(runningIndexByKey.keys())) {
        if (existingKey.startsWith(`${stepKey}|`)) {
          runningIndexByKey.delete(existingKey);
        }
      }
      continue;
    }

    if (isRunningTick && runningIndexByKey.has(key)) {
      const idx = runningIndexByKey.get(key)!;
      result[idx] = annotation;
      latestIndexByStep.set(stepKey, idx);
      continue;
    }

    result.push(annotation);
    latestIndexByStep.set(stepKey, result.length - 1);

    if (isRunningTick) {
      runningIndexByKey.set(key, result.length - 1);
    }

    if (annotation.type === "done" && annotation.step) {
      for (const existingKey of Array.from(runningIndexByKey.keys())) {
        if (existingKey.startsWith(`${annotation.step}|`)) {
          runningIndexByKey.delete(existingKey);
        }
      }
    }
  }

  return result;
}

// ── Icon mapping ────────────────────────────────────────────────

function StepIcon({ step, className }: { step?: string; className?: string }) {
  const cls = cn("w-3 h-3", className);
  switch (step) {
    case "search": return <Search className={cls} />;
    case "memory": return <Database className={cls} />;
    case "planner": return <Brain className={cls} />;
    case "subtask": return <Cpu className={cls} />;
    case "verify": return <Shield className={cls} />;
    case "synthesis": return <Zap className={cls} />;
    default: return <Workflow className={cls} />;
  }
}

// ── Color mapping ───────────────────────────────────────────────

function stepColor(step?: string): { bg: string; text: string; border: string } {
  switch (step) {
    case "search": return { bg: "bg-sky-500/10", text: "text-sky-400", border: "border-sky-500/20" };
    case "memory": return { bg: "bg-violet-500/10", text: "text-violet-400", border: "border-violet-500/20" };
    case "planner": return { bg: "bg-amber-500/10", text: "text-amber-400", border: "border-amber-500/20" };
    case "subtask": return { bg: "bg-cyan-500/10", text: "text-cyan-400", border: "border-cyan-500/20" };
    case "verify": return { bg: "bg-emerald-500/10", text: "text-emerald-400", border: "border-emerald-500/20" };
    case "synthesis": return { bg: "bg-fuchsia-500/10", text: "text-fuchsia-400", border: "border-fuchsia-500/20" };
    default: return { bg: "bg-blue-500/10", text: "text-blue-400", border: "border-blue-500/20" };
  }
}

// ── Main Component ──────────────────────────────────────────────

export default function AgenticAnnotationBlock({ annotations }: Props) {
  const [isExpanded, setIsExpanded] = useState(true);

  if (!annotations || annotations.length === 0) return null;

  // Filter for our custom agentic annotations
  const validAnnotations = annotations.filter(
    (a): a is ChainStep =>
      typeof a === "object" && a !== null && "type" in a && "message" in a
  );

  if (validAnnotations.length === 0) return null;

  const displayAnnotations = compressAnnotations(validAnnotations);

  // Group annotations into pipeline stages for the visual chain
  const allDone = displayAnnotations.length > 0 && displayAnnotations[displayAnnotations.length - 1].type === "done";
  const stageOrder = ["planner", "memory", "search", "subtask", "verify", "synthesis"] as const;
  const stageLabel: Record<(typeof stageOrder)[number], string> = {
    planner: "Plan",
    memory: "Memory",
    search: "Search",
    subtask: "Execute",
    verify: "Verify",
    synthesis: "Synthesize",
  };

  const presentStages = stageOrder.filter((stage) =>
    displayAnnotations.some((a) => a.step === stage)
  );

  const completedStages = new Set(
    displayAnnotations
      .filter((a) => a.type === "done" && a.step)
      .map((a) => a.step as (typeof stageOrder)[number])
  );

  const latestStep = displayAnnotations[displayAnnotations.length - 1]?.step as
    | (typeof stageOrder)[number]
    | undefined;

  const activeStage = latestStep && presentStages.includes(latestStep)
    ? latestStep
    : presentStages.find((s) => !completedStages.has(s));

  const activeIndex = activeStage ? presentStages.indexOf(activeStage) : -1;
  const previousStage = activeIndex > 0 ? presentStages[activeIndex - 1] : undefined;
  const nextStage = activeIndex >= 0 && activeIndex + 1 < presentStages.length
    ? presentStages[activeIndex + 1]
    : undefined;

  const completedCount = presentStages.filter((s) => completedStages.has(s)).length;
  const progressPercent = presentStages.length
    ? Math.round((completedCount / presentStages.length) * 100)
    : 0;

  return (
    <div className="mb-3 w-full rounded-xl border border-border/30 bg-background/50 shadow-sm overflow-hidden backdrop-blur-sm transition-all duration-300">
      {/* Header — toggleable */}
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className={cn(
          "flex items-center gap-2 w-full px-4 py-2.5 text-xs font-semibold tracking-wide uppercase transition-colors",
          "bg-gradient-to-r from-primary/5 to-primary/10 hover:from-primary/10 hover:to-primary/15",
          isExpanded && "border-b border-border/30"
        )}
      >
        <Workflow className={cn("w-3.5 h-3.5", allDone ? "text-green-500" : "text-blue-500")} />
        <span className="text-muted-foreground font-medium">
          Orchestration Pipeline
        </span>
        <span className={cn(
          "ml-1 flex items-center justify-center px-1.5 py-0.5 rounded-full text-[10px] font-bold tracking-tight",
          allDone
            ? "bg-green-500/15 text-green-500"
            : "bg-blue-500/15 text-blue-500"
        )}>
          {displayAnnotations.length} STEPS
        </span>
        <div className="ml-auto">
          {isExpanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
          )}
        </div>
      </button>

      {/* Chain Steps */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="overflow-hidden bg-background/30"
          >
            <div className="px-3 pt-2 pb-1 border-b border-border/20">
              <div className="flex items-center justify-between text-[10px] text-muted-foreground uppercase tracking-wide">
                <span>Pipeline Progress</span>
                <span>{progressPercent}%</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-border/40 overflow-hidden">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${progressPercent}%` }}
                  transition={{ duration: 0.35, ease: "easeOut" }}
                  className={cn(
                    "h-full rounded-full",
                    allDone ? "bg-green-500/80" : "bg-blue-500/80"
                  )}
                />
              </div>
              <div className="mt-2 flex items-center gap-1.5 text-[10px]">
                {previousStage && (
                  <span className="px-1.5 py-0.5 rounded-md border border-green-500/30 bg-green-500/10 text-green-400">
                    Prev: {stageLabel[previousStage]}
                  </span>
                )}
                {activeStage && (
                  <span className="px-1.5 py-0.5 rounded-md border border-blue-500/40 bg-blue-500/10 text-blue-400">
                    Now: {stageLabel[activeStage]}
                  </span>
                )}
                {nextStage && !allDone && (
                  <span className="px-1.5 py-0.5 rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-400">
                    Next: {stageLabel[nextStage]}
                  </span>
                )}
              </div>
            </div>

            <div className="py-2 px-1">
              {displayAnnotations.map((annotation, i) => {
                const isLatest = i === displayAnnotations.length - 1;
                const isCompleted =
                  annotation.type === "done" ||
                  (!isLatest && displayAnnotations.slice(i + 1).some((a) => a.type === "done"));
                const colors = stepColor(annotation.step);
                const isLast = i === displayAnnotations.length - 1;

                return (
                  <div key={i} className="flex items-stretch">
                    {/* Vertical connector line + node dot */}
                    <div className="flex flex-col items-center w-8 shrink-0">
                      {/* Top connector line */}
                      {i > 0 && (
                        <div className={cn(
                          "w-px h-2 transition-colors duration-500",
                          isCompleted ? "bg-green-500/40" : "bg-border/40"
                        )} />
                      )}

                      {/* Node circle wrapper for pulse effect */}
                      <div className="relative flex items-center justify-center">
                        {/* Pulse effect for currently running step */}
                        {!isCompleted && (
                          <motion.div
                            animate={{ scale: [1, 1.5, 1], opacity: [0.5, 0, 0.5] }}
                            transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
                            className={cn("absolute inset-0 rounded-full", colors.bg)}
                          />
                        )}
                        <motion.div
                          initial={{ scale: 0 }}
                          animate={{ scale: 1 }}
                          transition={{ delay: i * 0.05, type: "spring", stiffness: 500 }}
                          className={cn(
                            "relative flex items-center justify-center w-5 h-5 rounded-full shrink-0 transition-all duration-500 border z-10",
                            isCompleted
                              ? "bg-green-500/15 border-green-500/30 text-green-500"
                              : cn(colors.bg, colors.border, colors.text)
                          )}
                        >
                          {isCompleted ? (
                            <Check className="w-3 h-3 text-[10px]" strokeWidth={3} />
                          ) : (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          )}
                        </motion.div>
                      </div>

                      {/* Bottom connector line */}
                      {!isLast && (
                        <div className={cn(
                          "w-px flex-1 min-h-[8px] transition-colors duration-500",
                          isCompleted ? "bg-green-500/40" : "bg-border/40"
                        )} />
                      )}
                    </div>

                    {/* Step content */}
                    <motion.div
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: i * 0.05 + 0.1, duration: 0.15 }}
                      className="flex-1 pb-2 pt-0.5 min-w-0"
                    >
                      <div className="flex items-center gap-1.5">
                        {annotation.step && (
                          <StepIcon
                            step={annotation.step}
                            className={cn(
                              "shrink-0",
                              isCompleted ? "text-muted-foreground" : colors.text
                            )}
                          />
                        )}
                        <span
                          className={cn(
                            "text-xs leading-tight truncate transition-colors duration-300",
                            isCompleted ? "text-muted-foreground" : "text-foreground font-medium"
                          )}
                        >
                          {annotation.message}
                        </span>
                      </div>

                      {/* Model badge */}
                      {annotation.model && (
                        <div className="flex items-center gap-1 mt-0.5 ml-[18px]">
                          <Cpu className="w-2.5 h-2.5 text-muted-foreground/50" />
                          <span className="text-[10px] text-muted-foreground/60 font-mono truncate">
                            {annotation.model}
                          </span>
                          {annotation.durationMs != null && (
                            <span className="text-[10px] text-muted-foreground/40">
                              · {annotation.durationMs}ms
                            </span>
                          )}
                        </div>
                      )}

                      {!isCompleted && isLatest && nextStage && !allDone && (
                        <div className="ml-[18px] mt-0.5 text-[10px] text-amber-400/90">
                          Next step: {stageLabel[nextStage]}
                        </div>
                      )}
                    </motion.div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
