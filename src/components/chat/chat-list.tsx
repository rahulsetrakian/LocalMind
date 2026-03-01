"use client";

import { Message } from "ai/react";
import React from "react";
import ChatMessage from "./chat-message";
import { ChatMessageList } from "../ui/chat/chat-message-list";
import {
  ChatBubble,
  ChatBubbleAvatar,
  ChatBubbleMessage,
} from "../ui/chat/chat-bubble";
import { ChatRequestOptions } from "ai";
import { motion, AnimatePresence } from "framer-motion";

interface ChatListProps {
  messages: Message[];
  isLoading: boolean;
  reload: (
    chatRequestOptions?: ChatRequestOptions
  ) => Promise<string | null | undefined>;
}

const ThinkingIndicator = () => (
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
            <span>LocalMind is thinking</span>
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

export default function ChatList({
  messages,
  isLoading,
  reload,
}: ChatListProps) {
  // Show thinking indicator when the model is loading AND the last message
  // is from the user (no assistant token has arrived yet).
  // Derived purely from stream state — can never get stuck.
  const showThinking =
    isLoading &&
    messages.length > 0 &&
    messages[messages.length - 1].role === "user";

  return (
    <div className="flex-1 w-full overflow-y-auto">
      <ChatMessageList>
        {messages.map((message, index) => (
          <ChatMessage
            key={message.id || index}
            message={message}
            isLast={index === messages.length - 1}
            isLoading={isLoading}
            reload={reload}
          />
        ))}
        {showThinking && <ThinkingIndicator />}
      </ChatMessageList>
    </div>
  );
}
