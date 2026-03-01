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
          const raw = firstUserMsg.content.slice(0, 60).trim();
          const title = raw.length < firstUserMsg.content.length ? raw + "…" : raw;
          setChatTitle(id, title);
        }
      }
    },
    onError: (error) => {
      router.replace("/");
      console.error(error.message);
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
  const router = useRouter();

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
      { body: { selectedModel, systemPrompt: ragCtx ? `${systemPrompt}\n\n${ragCtx}` : systemPrompt } }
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
    saveMessages(id, [...messages]);
  };

  return (
    <div className="flex flex-col w-full max-w-3xl h-full">
      <ChatTopbar
        isLoading={isLoading}
        chatId={id}
        messages={messages}
        setMessages={setMessages}
        onExport={handleExport}
      />

      {messages.length === 0 ? (
        <div className="flex flex-col h-full w-full items-center gap-6 justify-center px-4">
          <Image
            src="/localmind.png"
            alt="LocalMind"
            width={80}
            height={80}
            className="h-20 w-20 object-contain dark:invert drop-shadow-lg"
          />
          <p className="text-center text-xl font-semibold gradient-text tracking-tight">
            How can I help you today?
          </p>

          {/* Prompt template grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 w-full max-w-xl">
            {PROMPT_TEMPLATES.map((t) => (
              <motion.button
                key={t.label}
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => handleTemplateClick(t.prompt)}
                className="flex flex-col items-start gap-1 p-3 rounded-lg border bg-card hover:bg-accent text-left transition-colors text-sm"
              >
                <span className="text-base">{t.icon}</span>
                <span className="font-medium text-xs">{t.label}</span>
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
          />
          <ChatBottombar
            input={input}
            handleInputChange={handleInputChange}
            handleSubmit={onSubmit}
            onSubmitMessage={onSubmitMessage}
            isLoading={isLoading}
            stop={handleStop}
            setInput={setInput}
          />
        </>
      )}
    </div>
  );
}
