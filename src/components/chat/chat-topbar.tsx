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
import { CheckIcon, ClipboardIcon, DownloadIcon } from "lucide-react";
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

function parseModelInfo(data: Record<string, unknown>): ModelInfo {
  const info: ModelInfo = {};
  // parameter_size and quantization_level from model_info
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
  // context from details or model_info
  const details = data.details as Record<string, unknown> | undefined;
  if (details?.parameter_size && !info.parameters)
    info.parameters = details.parameter_size as string;
  if (details?.quantization_level && !info.quantization)
    info.quantization = details.quantization_level as string;

  // context window from model_info num_ctx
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

  const selectedModel = useChatStore((state) => state.selectedModel);
  const setSelectedModel = useChatStore((state) => state.setSelectedModel);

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
    <div className="w-full flex px-4 py-6 items-center justify-between lg:justify-center gap-2">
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

      <div className="flex items-center gap-1">
        {/* Model selector */}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              disabled={isLoading}
              variant="outline"
              role="combobox"
              aria-expanded={open}
              className="w-[260px] justify-between"
            >
              {selectedModel || "Select model"}
              <CaretSortIcon className="ml-2 h-4 w-4 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[260px] p-1">
            {models.length > 0 ? (
              models.map((model) => (
                <Button
                  key={model}
                  variant="ghost"
                  className="w-full"
                  onClick={() => handleModelChange(model)}
                >
                  {model}
                </Button>
              ))
            ) : (
              <Button variant="ghost" disabled className="w-full">
                No models available
              </Button>
            )}
          </PopoverContent>
        </Popover>

        {/* Model info button */}
        {selectedModel && (
          <Popover open={infoOpen} onOpenChange={setInfoOpen}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8">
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
      </div>

      {messages.length > 0 && (
        <div className="flex items-center gap-1">
          <ButtonWithTooltip side="bottom" toolTipText={copied ? "Copied!" : "Copy conversation"}>
            <Button variant="ghost" size="icon" onClick={handleCopyConversation}>
              {copied ? (
                <CheckIcon className="w-4 h-4 text-green-500 transition-all" />
              ) : (
                <ClipboardIcon className="w-4 h-4 transition-all" />
              )}
            </Button>
          </ButtonWithTooltip>
          <ButtonWithTooltip side="bottom" toolTipText="Export as Markdown (Ctrl+Shift+E)">
            <Button variant="ghost" size="icon" onClick={onExport}>
              <DownloadIcon className="w-4 h-4" />
            </Button>
          </ButtonWithTooltip>
        </div>
      )}
    </div>
  );
}
