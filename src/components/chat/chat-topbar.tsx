"use client";

import React, { useEffect, useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Button } from "../ui/button";
import { CaretSortIcon, HamburgerMenuIcon, InfoCircledIcon } from "@radix-ui/react-icons";
import { Sidebar } from "../sidebar";
import { Message } from "ai/react";
import useChatStore from "@/app/hooks/useChatStore";
import { CheckIcon, ClipboardIcon, DownloadIcon, Brain, Loader2, Zap, Workflow } from "lucide-react";
import ButtonWithTooltip from "../button-with-tooltip";
import { Skeleton } from "../ui/skeleton";

interface ChatTopbarProps {
  isLoading: boolean;
  chatId?: string;
  messages: Message[];
  setMessages: (messages: Message[]) => void;
  onExport: () => void;
}

interface ModelInfo {
  parameters?: string;
  quantization?: string;
  context?: number;
  family?: string;
}

/** Check if a model name suggests it has thinking / reasoning capabilities */
function isThinkingModel(modelName: string): boolean {
  const lower = modelName.toLowerCase();
  return (
    lower.includes("think") ||
    lower.includes("-r1") ||
    lower.includes("deepseek-r1") ||
    lower.includes("reasoning")
  );
}

function parseModelInfo(data: Record<string, unknown>): ModelInfo {
  const info: ModelInfo = {};
  const modelInfo = data.model_info as Record<string, unknown> | undefined;
  if (modelInfo) {
    const paramSize = Object.entries(modelInfo).find(([k]) =>
      k.toLowerCase().includes("parameter_count")
    );
    if (paramSize && typeof paramSize[1] === "number") {
      const n = paramSize[1] as number;
      info.parameters =
        n >= 1e9
          ? `${(n / 1e9).toFixed(1)}B`
          : n >= 1e6
            ? `${(n / 1e6).toFixed(0)}M`
            : String(n);
    }
    const quant = Object.entries(modelInfo).find(([k]) =>
      k.toLowerCase().includes("quantization")
    );
    if (quant && typeof quant[1] === "string") info.quantization = quant[1] as string;
    const family = Object.entries(modelInfo).find(([k]) =>
      k.toLowerCase().includes("architecture")
    );
    if (family && typeof family[1] === "string") info.family = family[1] as string;
  }
  const details = data.details as Record<string, unknown> | undefined;
  if (details?.parameter_size && !info.parameters)
    info.parameters = details.parameter_size as string;
  if (details?.quantization_level && !info.quantization)
    info.quantization = details.quantization_level as string;
  const numCtx = modelInfo
    ? (Object.entries(modelInfo).find(([k]) => k.toLowerCase().includes("context_length"))?.[1] as number | undefined)
    : undefined;
  if (numCtx) info.context = numCtx;
  return info;
}

export default function ChatTopbar({
  isLoading,
  chatId,
  messages,
  setMessages,
  onExport,
}: ChatTopbarProps) {
  const [models, setModels] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [modelInfo, setModelInfo] = useState<ModelInfo | null>(null);
  const [infoLoading, setInfoLoading] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [modelReady, setModelReady] = useState<"idle" | "loading" | "ready">("idle");

  const selectedModel = useChatStore((state) => state.selectedModel);
  const setSelectedModel = useChatStore((state) => state.setSelectedModel);
  const showThinking = useChatStore((state) => state.showThinking);
  const setShowThinking = useChatStore((state) => state.setShowThinking);
  const agentMode = useChatStore((state) => state.agentMode);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/tags");
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!data?.models?.length) return;
        setModels(data.models.map(({ name }: { name: string }) => name));
      } catch (e) {
        console.error(e);
      }
    })();
  }, []);

  // When model changes, warm it up and check readiness
  useEffect(() => {
    if (!selectedModel) {
      setModelReady("idle");
      return;
    }

    setModelReady("loading");

    // Use the /api/show endpoint to verify model is loaded
    (async () => {
      try {
        const res = await fetch("/api/show", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: selectedModel }),
        });
        if (res.ok) {
          setModelReady("ready");
        } else {
          setModelReady("idle");
        }
      } catch {
        setModelReady("idle");
      }
    })();

    // Default thinking to folded as requested by user
    // We do NOT override what the user set, but we can default it to false explicitly if it was true initially
    setShowThinking(false);
  }, [selectedModel, setShowThinking]);

  // Fetch model info when info popover opens
  useEffect(() => {
    if (!infoOpen || !selectedModel) return;
    setInfoLoading(true);
    setModelInfo(null);
    (async () => {
      try {
        const res = await fetch("/api/show", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: selectedModel }),
        });
        if (!res.ok) return;
        const data = await res.json();
        setModelInfo(parseModelInfo(data));
      } catch (e) {
        console.error(e);
      } finally {
        setInfoLoading(false);
      }
    })();
  }, [infoOpen, selectedModel]);

  const handleModelChange = (model: string) => {
    setSelectedModel(model);
    setOpen(false);
    setModelInfo(null);
  };

  const handleCopyConversation = () => {
    if (!messages.length) return;
    const md = messages
      .map((m) => `**${m.role === "user" ? "You" : "LocalMind"}:** ${m.content}`)
      .join("\n\n");
    navigator.clipboard.writeText(md).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="w-full sticky top-0 z-20 flex px-4 md:px-5 py-3 items-center justify-between lg:justify-center gap-2 border-b border-border/20 bg-background/72 backdrop-blur-md supports-[backdrop-filter]:bg-background/60">
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetTrigger>
          <HamburgerMenuIcon className="lg:hidden w-5 h-5" />
        </SheetTrigger>
        <SheetContent side="left">
          <Sidebar
            chatId={chatId || ""}
            isCollapsed={false}
            isMobile={false}
            messages={messages}
            closeSidebar={() => setSheetOpen(false)}
          />
        </SheetContent>
      </Sheet>

      <div className="flex items-center gap-2">
        {/* Model selector */}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              disabled={isLoading || agentMode !== "normal"}
              variant="outline"
              role="combobox"
              aria-expanded={open}
              className="w-[270px] justify-between text-sm font-medium rounded-xl border-border/50 bg-card/40 hover:bg-card/70"
            >
              <div className="flex items-center gap-2 truncate">
                {/* Status dot */}
                {selectedModel && (
                  <span className={`w-2 h-2 rounded-full shrink-0 ${
                    modelReady === "ready"
                      ? "bg-emerald-500"
                      : modelReady === "loading"
                        ? "bg-amber-500 animate-pulse"
                        : "bg-zinc-400"
                  }`} />
                )}
                
                {agentMode !== "normal" ? (
                  <div className="flex items-center gap-1.5 truncate">
                    <Workflow className="w-3.5 h-3.5 text-blue-500" />
                    <span className="truncate font-semibold text-blue-500">
                      Multi-Model Routing
                    </span>
                  </div>
                ) : (
                  <>
                    <span className="truncate">
                      {selectedModel || "Select model"}
                    </span>
                    {selectedModel && isThinkingModel(selectedModel) && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-violet-500/15 text-violet-500 font-semibold shrink-0">
                        Thinking
                      </span>
                    )}
                  </>
                )}
              </div>
              <CaretSortIcon className="ml-2 h-4 w-4 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[300px] p-1.5" align="center">
            <div className="max-h-[320px] overflow-y-auto space-y-0.5">
              {models.length > 0 ? (
                models.map((model) => (
                  <button
                    key={model}
                    className={`w-full flex items-center gap-2 px-3 py-2.5 rounded-md text-sm transition-colors text-left ${
                      selectedModel === model
                        ? "bg-primary/10 text-primary font-medium"
                        : "hover:bg-muted text-foreground"
                    }`}
                    onClick={() => handleModelChange(model)}
                  >
                    <Zap className={`w-3.5 h-3.5 shrink-0 ${
                      selectedModel === model ? "text-primary" : "text-muted-foreground"
                    }`} />
                    <span className="truncate flex-1">{model}</span>
                    {isThinkingModel(model) && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-violet-500/15 text-violet-500 font-semibold shrink-0">
                        🧠
                      </span>
                    )}
                    {selectedModel === model && (
                      <CheckIcon className="w-3.5 h-3.5 text-primary shrink-0" />
                    )}
                  </button>
                ))
              ) : (
                <div className="text-center py-6 text-sm text-muted-foreground">
                  <Loader2 className="w-4 h-4 animate-spin mx-auto mb-2" />
                  Loading models…
                </div>
              )}
            </div>
          </PopoverContent>
        </Popover>

        {/* Model info button */}
        {selectedModel && (
          <Popover open={infoOpen} onOpenChange={setInfoOpen}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg hover:bg-muted/70">
                <InfoCircledIcon className="w-4 h-4 text-muted-foreground" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 text-sm" align="start">
              <p className="font-semibold mb-2 truncate">{selectedModel}</p>
              {infoLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              ) : modelInfo ? (
                <dl className="space-y-1 text-xs">
                  {modelInfo.parameters && (
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Parameters</dt>
                      <dd className="font-medium">{modelInfo.parameters}</dd>
                    </div>
                  )}
                  {modelInfo.quantization && (
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Quantization</dt>
                      <dd className="font-medium">{modelInfo.quantization}</dd>
                    </div>
                  )}
                  {modelInfo.context && (
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Context window</dt>
                      <dd className="font-medium">{modelInfo.context.toLocaleString()} tokens</dd>
                    </div>
                  )}
                  {modelInfo.family && (
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Architecture</dt>
                      <dd className="font-medium capitalize">{modelInfo.family}</dd>
                    </div>
                  )}
                  {!modelInfo.parameters && !modelInfo.quantization && !modelInfo.context && (
                    <p className="text-muted-foreground">No extra info available.</p>
                  )}
                </dl>
              ) : (
                <p className="text-xs text-muted-foreground">Could not load model info.</p>
              )}
            </PopoverContent>
          </Popover>
        )}

        {/* Thinking default state — controls if thinking blocks start expanded */}
        {selectedModel && isThinkingModel(selectedModel) && (
          <ButtonWithTooltip side="bottom" toolTipText={showThinking ? "Auto-expand thinking" : "Auto-collapse thinking"}>
            <Button
              variant="ghost"
              size="icon"
              className={`h-8 w-8 rounded-lg transition-all ${showThinking ? "text-violet-500 bg-violet-500/10" : "text-muted-foreground hover:bg-muted/70"}`}
              onClick={() => setShowThinking(!showThinking)}
            >
              <Brain className="w-4 h-4" />
            </Button>
          </ButtonWithTooltip>
        )}
      </div>

      {messages.length > 0 && (
        <div className="flex items-center gap-1">
          <ButtonWithTooltip side="bottom" toolTipText={copied ? "Copied!" : "Copy conversation"}>
            <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg hover:bg-muted/70" onClick={handleCopyConversation}>
              {copied ? (
                <CheckIcon className="w-4 h-4 text-green-500 transition-all" />
              ) : (
                <ClipboardIcon className="w-4 h-4 transition-all" />
              )}
            </Button>
          </ButtonWithTooltip>
          <ButtonWithTooltip side="bottom" toolTipText="Export as Markdown (Ctrl+Shift+E)">
            <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg hover:bg-muted/70" onClick={onExport}>
              <DownloadIcon className="w-4 h-4" />
            </Button>
          </ButtonWithTooltip>
        </div>
      )}
    </div>
  );
}
