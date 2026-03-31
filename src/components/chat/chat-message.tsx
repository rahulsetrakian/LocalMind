import React, { memo, useMemo, useState } from "react";
import { motion } from "framer-motion";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Message } from "ai/react";
import { ChatRequestOptions } from "ai";
import { CheckIcon, CopyIcon } from "@radix-ui/react-icons";
import { RefreshCcw, Code2, SquarePen } from "lucide-react";
import Image from "next/image";
import {
  ChatBubble,
  ChatBubbleAvatar,
  ChatBubbleMessage,
} from "../ui/chat/chat-bubble";
import ButtonWithTooltip from "../button-with-tooltip";
import { Button } from "../ui/button";
import CodeDisplayBlock from "../code-display-block";
import useChatStore from "@/app/hooks/useChatStore";
import ThinkingBlock from "./ThinkingBlock";
import ToolCallBlock from "./ToolCallBlock";
import AgenticAnnotationBlock from "./AgenticAnnotationBlock";
import { cn } from "@/lib/utils";

export type ChatMessageProps = {
  message: Message;
  isLast: boolean;
  isLoading: boolean | undefined;
  reload: (chatRequestOptions?: ChatRequestOptions) => Promise<string | null | undefined>;
  setEditPrompt?: (content: string) => void;
};

const MOTION_CONFIG = {
  initial: { opacity: 0, scale: 1, y: 20, x: 0 },
  animate: { opacity: 1, scale: 1, y: 0, x: 0 },
  exit: { opacity: 0, scale: 1, y: 20, x: 0 },
  transition: {
    opacity: { duration: 0.1 },
    layout: {
      type: "spring",
      bounce: 0.3,
      duration: 0.2,
    },
  },
};

function ChatMessage({ message, isLast, isLoading, reload, setEditPrompt }: ChatMessageProps) {
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [showRaw, setShowRaw] = useState(false);
  const userName = useChatStore((state) => state.userName);
  const showThinking = useChatStore((state) => state.showThinking);
  const userInitials = userName.substring(0, 2).toUpperCase();

  // Is this message actively streaming?
  const isStreaming = isLast && isLoading && message.role === "assistant";

  // Extract "think" content from Deepseek R1 models and clean message (rest) content
  const { thinkContent, cleanContent } = useMemo(() => {
    const getThinkContent = (content: string) => {
      const match = content.match(/<think>([\s\S]*?)(?:<\/think>|$)/);
      return match ? match[1].trim() : null;
    };

    let extractedThink = message.role === "assistant" ? getThinkContent(message.content) : null;
    if (!extractedThink && message.role === "assistant" && (message as any).reasoning) {
      extractedThink = (message as any).reasoning;
    }

    return {
      thinkContent: extractedThink,
      cleanContent: message.content.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '').trim(),
    };
  }, [message.content, message.role, (message as any).reasoning]);

  const contentParts = useMemo(() => cleanContent.split("```"), [cleanContent]);

  const handleCopy = () => {
    navigator.clipboard.writeText(message.content);
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 1500);
  };

  const renderAttachments = () => (
    <div className="flex gap-2">
      {message.experimental_attachments
        ?.filter((attachment) => attachment.contentType?.startsWith("image/"))
        .map((attachment, index) => (
          <Image
            key={`${message.id}-${index}`}
            src={attachment.url}
            width={200}
            height={200}
            alt="attached image"
            className="rounded-md object-contain"
          />
        ))}
    </div>
  );

  // Always shows ThinkingBlock when there's think content.
  // showThinking controls whether it starts expanded (like Claude's fold/unfold).
  const renderThinkingProcess = () =>
    thinkContent && message.role === "assistant" && (
      <ThinkingBlock content={thinkContent} isStreaming={isStreaming} defaultOpen={showThinking} />
    );

  const renderAnnotations = () => (
    <AgenticAnnotationBlock annotations={message.annotations} />
  );

  const renderContent = () => (
    contentParts.map((part, index) => (
      index % 2 === 0 ? (
        <Markdown key={index} remarkPlugins={[remarkGfm]}>{part}</Markdown>
      ) : (
        <pre className="whitespace-pre-wrap" key={index}>
          <CodeDisplayBlock code={part} />
        </pre>
      )
    ))
  );

  const renderToolInvocations = () => {
    if (!message.toolInvocations?.length) return null;
    return (
      <div className="flex flex-col gap-1 w-full max-w-full my-2">
        {message.toolInvocations.map((invocation) => (
          <ToolCallBlock
            key={invocation.toolCallId}
            toolName={invocation.toolName}
            input={JSON.stringify(invocation.args || {}, null, 2)}
            output={'result' in invocation ? JSON.stringify(invocation.result, null, 2) : ''}
            isLoading={!('result' in invocation)}
          />
        ))}
      </div>
    );
  };

  const renderActionButtons = () => (
    <div className={cn(
      "pt-2 flex gap-1 items-center",
      message.role === "user" ? "text-primary-foreground/70 justify-end" : "text-muted-foreground"
    )}>
      {message.role === "assistant" && !isLoading && thinkContent && (
        <ButtonWithTooltip side="bottom" toolTipText={showRaw ? "Formatted view" : "Raw stream"}>
          <Button
            onClick={() => setShowRaw(!showRaw)}
            variant="ghost"
            size="icon"
            className={`h-4 w-4 ${showRaw ? 'text-blue-500' : ''}`}
          >
            <Code2 className="w-3.5 h-3.5 transition-all" />
          </Button>
        </ButtonWithTooltip>
      )}

      {!isLoading && (
        <ButtonWithTooltip side="bottom" toolTipText="Copy">
          <Button
            onClick={handleCopy}
            variant="ghost"
            size="icon"
            className="h-4 w-4"
          >
            {isCopied ? (
              <CheckIcon className="w-3.5 h-3.5 transition-all" />
            ) : (
              <CopyIcon className="w-3.5 h-3.5 transition-all" />
            )}
          </Button>
        </ButtonWithTooltip>
      )}

      {message.role === "user" && !isLoading && setEditPrompt && (
        <ButtonWithTooltip side="bottom" toolTipText="Edit & Resend">
          <Button
            onClick={() => setEditPrompt(message.content)}
            variant="ghost"
            size="icon"
            className="h-4 w-4"
          >
            <SquarePen className="w-3.5 h-3.5 transition-all" />
          </Button>
        </ButtonWithTooltip>
      )}

      {message.role === "assistant" && !isLoading && isLast && (
        <ButtonWithTooltip side="bottom" toolTipText="Regenerate">
          <Button
            variant="ghost"
            size="icon"
            className="h-4 w-4"
            onClick={() => reload()}
          >
            <RefreshCcw className="w-3.5 h-3.5 scale-100 transition-all" />
          </Button>
        </ButtonWithTooltip>
      )}
    </div>
  );

  return (
    <motion.div {...MOTION_CONFIG} className="flex flex-col gap-2 whitespace-pre-wrap">
      <ChatBubble variant={message.role === "user" ? "sent" : "received"}>
        <ChatBubbleAvatar
          src={message.role === "assistant" ? "/localmind.png" : ""}
          width={6}
          height={6}
          className="object-contain dark:invert"
          fallback={message.role === "user" ? userInitials : ""}
        />
        <ChatBubbleMessage>
          {message.role === "assistant" && showRaw ? (
            <pre className="whitespace-pre-wrap font-mono text-xs text-muted-foreground leading-relaxed">
              {message.content}
            </pre>
          ) : (
            <>
              {renderAnnotations()}
              {renderThinkingProcess()}
              {renderAttachments()}
              {renderToolInvocations()}
              {renderContent()}
            </>
          )}
          {renderActionButtons()}
        </ChatBubbleMessage>
      </ChatBubble>
    </motion.div>
  );
}

export default memo(ChatMessage, (prevProps, nextProps) => {
  if (nextProps.isLast) return false;
  return prevProps.isLast === nextProps.isLast && prevProps.message === nextProps.message;
});