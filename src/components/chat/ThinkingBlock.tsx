"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ChevronDown, Brain } from "lucide-react";
import { cn } from "@/lib/utils";

interface ThinkingBlockProps {
  content: string;
  isStreaming?: boolean;
  defaultOpen?: boolean;
}

export default function ThinkingBlock({ content, isStreaming, defaultOpen = true }: ThinkingBlockProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  if (!content && !isStreaming) return null;

  return (
    <div className="mb-3 w-full rounded-xl border border-violet-500/20 bg-violet-500/5 shadow-sm overflow-hidden backdrop-blur-sm transition-all duration-300">
      {/* Header — always visible, click to fold/unfold */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={cn(
          "w-full flex items-center gap-2 px-4 py-2.5 text-xs font-semibold tracking-wide uppercase text-muted-foreground hover:text-foreground transition-colors",
          isOpen && "border-b border-violet-500/10"
        )}
      >
        <Brain className="w-3.5 h-3.5 shrink-0 text-violet-500" />
        <span className="flex items-center gap-1.5 font-medium">
          {isStreaming ? (
            <>
              <span className="text-violet-400">Thinking</span>
              <motion.span
                animate={{ opacity: [0.2, 1, 0.2] }}
                transition={{ duration: 1.5, repeat: Infinity }}
                className="text-violet-400"
              >
                ...
              </motion.span>
            </>
          ) : (
            <span className="text-violet-400">Thought process</span>
          )}
        </span>
        <span className="ml-auto text-[10px] text-muted-foreground/50 tracking-normal capitalize">
          {isOpen ? "collapse" : "expand"}
        </span>
        <motion.span
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={{ duration: 0.2 }}
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </motion.span>
      </button>

      {/* Body — collapsible thinking content */}
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            className="overflow-hidden bg-violet-500/5"
          >
            <div className="px-4 pb-4 pt-1 text-sm text-muted-foreground/80 italic leading-relaxed prose prose-sm dark:prose-invert max-w-none">
              {content ? (
                <Markdown remarkPlugins={[remarkGfm]}>{content}</Markdown>
              ) : isStreaming ? (
                <motion.div
                  animate={{ opacity: [0.3, 0.7, 0.3] }}
                  transition={{ duration: 2, repeat: Infinity }}
                  className="text-xs text-violet-400/60"
                >
                  Processing reasoning...
                </motion.div>
              ) : null}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
