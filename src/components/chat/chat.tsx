"use client";

import ChatTopbar from "./chat-topbar";
import ChatList from "./chat-list";
import ChatBottombar from "./chat-bottombar";
import { Attachment, ChatRequestOptions, generateId } from "ai";
import { Message, useChat } from "ai/react";
import React, { useEffect, useRef } from "react";
import { toast } from "sonner";
import useChatStore from "@/app/hooks/useChatStore";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { retrieveChunks, buildRagContext } from "@/lib/rag";
import { motion } from "framer-motion";

export interface ChatProps {
  id: string;
  initialMessages: Message[] | [];
  isMobile?: boolean;
}

function deriveChatTitle(content: string): string {
  const singleLine = content
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[#>*_`~\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!singleLine) return "New Chat";

  const clipped = singleLine.slice(0, 56).trim();
  return clipped.length < singleLine.length ? `${clipped}…` : clipped;
}

export default function Chat({ initialMessages, id, isMobile }: ChatProps) {
  const {
    messages,
    input,
    handleInputChange,
    handleSubmit,
    isLoading,
    stop,
    setMessages,
    setInput,
    reload,
    append,
  } = useChat({
    id,
    initialMessages,
    experimental_throttle: 50,
    onFinish: (message) => {
      const savedMessages = getMessagesById(id);
      saveMessages(id, [...savedMessages, message]);
      router.replace(`/c/${id}`);

      // Auto-generate chat title from the first user message if not yet set
      const chat = getChatById(id);
      if (!chat?.title) {
        const firstUserMsg = messages.find((m) => m.role === "user");
        if (firstUserMsg) {
          setChatTitle(id, deriveChatTitle(firstUserMsg.content));
        }
      }
    },
    onError: (error) => {
      console.error(error.message);
      toast.error("Generation ended early. Keeping conversation context so you can retry.");
    },
  });


  const formRef = useRef<HTMLFormElement>(null);
  const base64Images = useChatStore((state) => state.base64Images);
  const setBase64Images = useChatStore((state) => state.setBase64Images);
  const selectedModel = useChatStore((state) => state.selectedModel);
  const systemPrompt = useChatStore((state) => state.systemPrompt);
  const saveMessages = useChatStore((state) => state.saveMessages);
  const getMessagesById = useChatStore((state) => state.getMessagesById);
  const getChatById = useChatStore((state) => state.getChatById);
  const setChatTitle = useChatStore((state) => state.setChatTitle);
  const ragChunks = useChatStore((state) => state.ragChunks);
  const searchEnabled = useChatStore((state) => state.searchEnabled);
  const agentMode = useChatStore((state) => state.agentMode);
  const router = useRouter();

  const releaseRunningModels = () => {
    const payload = JSON.stringify({ all: true });

    // Prefer sendBeacon for refresh/navigation safety.
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([payload], { type: "application/json" });
      navigator.sendBeacon("/api/model/release", blob);
      return;
    }

    void fetch("/api/model/release", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {
      // Best-effort cleanup only.
    });
  };

  // Keyboard shortcuts: Ctrl+N = new chat, Ctrl+Shift+E = export chat
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === "n") {
        e.preventDefault();
        router.push("/");
      }
      if (e.ctrlKey && e.shiftKey && e.key === "E") {
        e.preventDefault();
        handleExport();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [messages]);

  // If user refreshes or navigates away while streaming, request model unload.
  useEffect(() => {
    if (!isLoading) return;

    const onBeforeUnload = () => {
      releaseRunningModels();
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onBeforeUnload);

    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onBeforeUnload);
    };
  }, [isLoading]);

  const handleExport = () => {
    if (!messages.length) return;
    const md = messages
      .map((m) => `## ${m.role === "user" ? "You" : "LocalMind"}\n\n${m.content}`)
      .join("\n\n---\n\n");
    const blob = new Blob([md], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `localmind-chat-${new Date().toISOString().split("T")[0]}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    window.history.replaceState({}, "", `/c/${id}`);

    if (!selectedModel) {
      toast.error("Please select a model");
      return;
    }

    const userMessage: Message = {
      id: generateId(),
      role: "user",
      content: input,
    };

    // RAG: retrieve relevant chunks and prepend context
    const ragCtx = ragChunks.length ? buildRagContext(retrieveChunks(input, ragChunks)) : "";

    const attachments: Attachment[] = base64Images
      ? base64Images.map((image) => ({
        contentType: "image/base64",
        url: image,
      }))
      : [];

    const requestOptions: ChatRequestOptions = {
      body: {
        selectedModel,
        systemPrompt: ragCtx ? `${systemPrompt}\n\n${ragCtx}` : systemPrompt,
        searchEnabled,
        chatId: id,
        agentMode,
      },
      ...(base64Images && {
        data: { images: base64Images },
        experimental_attachments: attachments,
      }),
    };

    handleSubmit(e, requestOptions);
    saveMessages(id, [...messages, userMessage]);
    setBase64Images(null);
  };

  // Used by ChatBottombar when file content is attached — avoids stale closure issues
  // by calling append() directly with the fully-formed content.
  const onSubmitMessage = async (content: string) => {
    if (!selectedModel) {
      toast.error("Please select a model");
      return;
    }
    window.history.replaceState({}, "", `/c/${id}`);
    const userMessage: Message = { id: generateId(), role: "user", content };
    saveMessages(id, [...messages, userMessage]);
    setInput("");

    // RAG: retrieve relevant chunks and prepend context
    const ragCtx = ragChunks.length ? buildRagContext(retrieveChunks(content, ragChunks)) : "";

    await append(
      { role: "user", content },
      {
        body: {
          selectedModel,
          systemPrompt: ragCtx ? `${systemPrompt}\n\n${ragCtx}` : systemPrompt,
          searchEnabled,
          chatId: id,
          agentMode,
        },
      }
    );
  };

  // Prompt templates shown on the empty chat screen
  const PROMPT_TEMPLATES = [
    { label: "Summarize text", icon: "📝", prompt: "Please summarize the following text for me:\n\n" },
    { label: "Fix my code", icon: "🐛", prompt: "Please fix the following code and explain what was wrong:\n\n" },
    { label: "Explain simply", icon: "💡", prompt: "Explain the following concept in simple terms, as if to a beginner:\n\n" },
    { label: "Brainstorm ideas", icon: "🧠", prompt: "Help me brainstorm ideas for: " },
    { label: "Write an email", icon: "✉️", prompt: "Write a professional email about: " },
    { label: "Review & critique", icon: "🔍", prompt: "Please review and critique the following:\n\n" },
  ];

  const handleTemplateClick = (prompt: string) => {
    setInput(prompt);
  };

  const removeLatestMessage = () => {
    const updatedMessages = messages.slice(0, -1);
    setMessages(updatedMessages);
    saveMessages(id, updatedMessages);
    return updatedMessages;
  };

  const handleStop = () => {
    stop();
    releaseRunningModels();
    saveMessages(id, [...messages]);
  };

  return (
    <div className="chat-canvas flex h-full w-full flex-col overflow-hidden">
      <ChatTopbar
        isLoading={isLoading}
        chatId={id}
        messages={messages}
        setMessages={setMessages}
        onExport={handleExport}
      />

      {messages.length === 0 ? (
        <div className="flex flex-col h-full w-full items-center gap-8 justify-center px-5 md:px-8">
          <div className="flex flex-col items-center gap-3">
            <Image
              src="/localmind.png"
              alt="LocalMind"
              width={48}
              height={48}
              className="h-12 w-12 object-contain dark:invert opacity-60"
            />
            <p className="text-center text-lg font-medium text-muted-foreground">
              What would you like to explore?
            </p>
          </div>

          {/* Prompt template grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 w-full max-w-lg">
            {PROMPT_TEMPLATES.map((t) => (
              <motion.button
                key={t.label}
                whileHover={{ scale: 1.02, y: -1 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => handleTemplateClick(t.prompt)}
                className="flex flex-col items-start gap-1.5 p-3 rounded-xl border border-border/40 bg-card/50 hover:bg-card hover:border-border/80 text-left transition-all duration-200 text-sm group"
              >
                <span className="text-base opacity-70 group-hover:opacity-100 transition-opacity">{t.icon}</span>
                <span className="font-medium text-xs text-muted-foreground group-hover:text-foreground transition-colors">{t.label}</span>
              </motion.button>
            ))}
          </div>

          <ChatBottombar
            input={input}
            handleInputChange={handleInputChange}
            handleSubmit={onSubmit}
            onSubmitMessage={onSubmitMessage}
            isLoading={isLoading}
            stop={handleStop}
            setInput={setInput}
            hasHistory={messages.length > 0}
          />
        </div>
      ) : (
        <>
          <ChatList
            messages={messages}
            isLoading={isLoading}
            reload={async () => {
              removeLatestMessage();
              const requestOptions: ChatRequestOptions = {
                body: { selectedModel, systemPrompt },
              };
              return reload(requestOptions);
            }}
            setEditPrompt={setInput}
          />
          <ChatBottombar
            input={input}
            handleInputChange={handleInputChange}
            handleSubmit={onSubmit}
            onSubmitMessage={onSubmitMessage}
            isLoading={isLoading}
            stop={handleStop}
            setInput={setInput}
            hasHistory={messages.length > 0}
          />
        </>
      )}
    </div>
  );
}
