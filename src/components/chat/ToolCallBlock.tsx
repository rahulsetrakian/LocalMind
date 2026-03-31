"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronDown, Search, Calculator, Brain, Database } from "lucide-react";

interface ToolCallBlockProps {
  toolName: string;
  input: string;
  output: string;
  isLoading?: boolean;
}

const TOOL_ICONS: Record<string, React.ReactNode> = {
  search: <Search className="w-3.5 h-3.5" />,
  calculate: <Calculator className="w-3.5 h-3.5" />,
  remember: <Database className="w-3.5 h-3.5" />,
  recall: <Database className="w-3.5 h-3.5" />,
  list_memory: <Database className="w-3.5 h-3.5" />,
};

const TOOL_LABELS: Record<string, string> = {
  search: "Web Search",
  calculate: "Calculator",
  remember: "Storing Memory",
  recall: "Recalling Memory",
  list_memory: "Listing Memory",
};

export default function ToolCallBlock({
  toolName,
  input,
  output,
  isLoading,
}: ToolCallBlockProps) {
  const [isOpen, setIsOpen] = useState(false);

  const icon = TOOL_ICONS[toolName] ?? <Brain className="w-3.5 h-3.5" />;
  const label = TOOL_LABELS[toolName] ?? toolName;

  return (
    <div className="my-2 rounded-lg border border-border/50 bg-muted/20 overflow-hidden text-sm">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
      >
        <span className="shrink-0">{icon}</span>
        <span className="flex items-center gap-1.5">
          {label}
          {isLoading && (
            <motion.span
              animate={{ opacity: [0.3, 1, 0.3] }}
              transition={{ duration: 1.2, repeat: Infinity }}
              className="text-blue-500"
            >
              ●
            </motion.span>
          )}
        </span>
        <motion.span
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={{ duration: 0.2 }}
          className="ml-auto"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </motion.span>
      </button>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            className="overflow-hidden"
          >
            <div className="px-3 pb-3 space-y-2">
              {input && (
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground/60 mb-1">
                    Input
                  </p>
                  <pre className="text-xs font-mono bg-background/50 rounded p-2 whitespace-pre-wrap break-words">
                    {input}
                  </pre>
                </div>
              )}
              {output && (
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground/60 mb-1">
                    Output
                  </p>
                  <pre className="text-xs font-mono bg-background/50 rounded p-2 whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                    {output}
                  </pre>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
