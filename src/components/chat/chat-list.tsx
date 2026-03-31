"use client";

import { Message } from "ai/react";
import React, { useEffect, useState } from "react";
import ChatMessage from "./chat-message";
import { ChatMessageList } from "../ui/chat/chat-message-list";
import {
  ChatBubble,
  ChatBubbleAvatar,
  ChatBubbleMessage,
} from "../ui/chat/chat-bubble";
import { ChatRequestOptions } from "ai";
import { motion, AnimatePresence } from "framer-motion";
import useChatStore from "@/app/hooks/useChatStore";

interface ChatListProps {
  messages: Message[];
  isLoading: boolean;
  reload: (
    chatRequestOptions?: ChatRequestOptions
  ) => Promise<string | null | undefined>;
  setEditPrompt?: (content: string) => void;
}

const ThinkingIndicator = ({
  stageLabel,
  seconds,
}: {
  stageLabel: string;
  seconds: string;
}) => (
  <AnimatePresence>
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: 0.2 }}
    >
      <ChatBubble variant="received">
        <ChatBubbleAvatar
          src="/localmind.png"
          width={6}
          height={6}
          className="object-contain dark:invert"
        />
        <ChatBubbleMessage>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span>{stageLabel}</span>
            <span className="text-xs text-muted-foreground/70">{seconds}s</span>
            <span className="flex gap-1 items-center">
              {[0, 1, 2].map((i) => (
                <motion.span
                  key={i}
                  className="inline-block w-1 h-1 rounded-full bg-muted-foreground"
                  animate={{ y: [0, -4, 0] }}
                  transition={{
                    duration: 0.6,
                    repeat: Infinity,
                    delay: i * 0.15,
                    ease: "easeInOut",
                  }}
                />
              ))}
            </span>
          </div>
        </ChatBubbleMessage>
      </ChatBubble>
    </motion.div>
  </AnimatePresence>
);

const OrchestrationPendingIndicator = ({
  agentMode,
  activeStep,
  seconds,
  loadingElapsedMs,
}: {
  agentMode: string;
  activeStep: number;
  seconds: string;
  loadingElapsedMs: number;
}) => {
  const pendingSteps = [
    "Initialize pipeline",
    "Select planner and synthesis models",
    "Prepare evidence search",
    "Awaiting first orchestrator step...",
    "Queue planner decomposition",
    "Queue subtask execution",
    "Queue verification and synthesis",
  ];

  const statusHints = [
    "Negotiating runtime capabilities",
    "Warming model routing graph",
    "Checking evidence guard thresholds",
    "Preparing chained execution state",
  ];

  const clampedActiveStep = Math.max(0, Math.min(activeStep, pendingSteps.length - 1));
  const nextStep = clampedActiveStep + 1 < pendingSteps.length
    ? pendingSteps[clampedActiveStep + 1]
    : "Waiting for first streamed token";
  const progressPercent = Math.round(((clampedActiveStep + 1) / pendingSteps.length) * 100);
  const statusIdx = Math.floor(loadingElapsedMs / 900) % statusHints.length;
  const liveStatus = statusHints[statusIdx];

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 8 }}
        transition={{ duration: 0.2 }}
      >
        <ChatBubble variant="received">
          <ChatBubbleAvatar
            src="/localmind.png"
            width={6}
            height={6}
            className="object-contain dark:invert"
          />
          <ChatBubbleMessage>
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span>Starting {agentMode} orchestration</span>
                <span className="text-xs text-muted-foreground/70">{seconds}s</span>
                <span className="text-[10px] text-blue-400/90">{progressPercent}%</span>
              </div>

              <div className="h-1.5 rounded-full bg-border/40 overflow-hidden">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${progressPercent}%` }}
                  transition={{ duration: 0.35, ease: "easeOut" }}
                  className="h-full rounded-full bg-blue-500/80"
                />
              </div>

              <div className="text-[10px] text-blue-300/90">
                {liveStatus}
              </div>

              {pendingSteps.map((label, index) => {
                const isDone = index < clampedActiveStep;
                const isActive = index === clampedActiveStep;
                return (
                <div key={label} className="flex items-center gap-2 text-xs">
                  <span
                    className={
                      "inline-flex h-4 w-4 items-center justify-center rounded-full border text-[10px] transition-colors " +
                      (isDone
                        ? "border-green-500/50 text-green-400"
                        : isActive
                          ? "border-blue-500/60 text-blue-400"
                          : "border-border/50 text-muted-foreground")
                    }
                  >
                    {isDone ? "✓" : index + 1}
                  </span>
                  <span className={isActive ? "text-foreground" : "text-muted-foreground"}>{label}</span>
                </div>
                );
              })}

              <div className="text-[10px] text-amber-300/90">
                Next: {nextStep}
              </div>
            </div>
          </ChatBubbleMessage>
        </ChatBubble>
      </motion.div>
    </AnimatePresence>
  );
};

export default function ChatList({
  messages,
  isLoading,
  reload,
  setEditPrompt,
}: ChatListProps) {
  const agentMode = useChatStore((state) => state.agentMode);

  const [loadingElapsedMs, setLoadingElapsedMs] = useState(0);
  useEffect(() => {
    if (!isLoading) {
      setLoadingElapsedMs(0);
      return;
    }

    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setLoadingElapsedMs(Date.now() - startedAt);
    }, 250);

    return () => window.clearInterval(timer);
  }, [isLoading]);

  // Show thinking indicator when the model is loading AND the last message
  // is from the user (no assistant token has arrived yet).
  // Derived purely from stream state — can never get stuck.
  const showThinking =
    isLoading &&
    messages.length > 0 &&
    messages[messages.length - 1].role === "user";

  const showClassicThinking = showThinking && agentMode === "normal";
  const showOrchestrationPending = showThinking && agentMode !== "normal";
  const activePendingStep =
    loadingElapsedMs < 1200 ? 0 :
    loadingElapsedMs < 2600 ? 1 :
    loadingElapsedMs < 4200 ? 2 :
    loadingElapsedMs < 6200 ? 3 :
    loadingElapsedMs < 8400 ? 4 :
    loadingElapsedMs < 11000 ? 5 : 6;
  const seconds = (loadingElapsedMs / 1000).toFixed(1);
  const normalStageLabel =
    loadingElapsedMs < 2000
      ? "Connecting to local model"
      : loadingElapsedMs < 7000
        ? "Local model is thinking"
        : "Still processing your request";

  return (
    <div className="flex-1 w-full overflow-y-auto hidden-scrollbar">
      <ChatMessageList>
        {messages.map((message, index) => (
          <ChatMessage
            key={message.id || index}
            message={message}
            isLast={index === messages.length - 1}
            isLoading={isLoading}
            reload={reload}
            setEditPrompt={setEditPrompt}
          />
        ))}
        {showClassicThinking && (
          <ThinkingIndicator stageLabel={normalStageLabel} seconds={seconds} />
        )}
        {showOrchestrationPending && (
          <OrchestrationPendingIndicator
            agentMode={agentMode}
            activeStep={activePendingStep}
            seconds={seconds}
            loadingElapsedMs={loadingElapsedMs}
          />
        )}
      </ChatMessageList>
    </div>
  );
}
