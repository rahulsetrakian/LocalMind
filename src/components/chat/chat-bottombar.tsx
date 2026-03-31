"use client";

import React, { useEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import { motion, AnimatePresence } from "framer-motion";
import { Cross2Icon, StopIcon } from "@radix-ui/react-icons";
import { Paperclip, SendHorizonal, FileText, X, Globe } from "lucide-react";
import MultiImagePicker from "../image-embedder";
import useChatStore from "@/app/hooks/useChatStore";
import Image from "next/image";
import { ChatRequestOptions } from "ai";
import { ChatInput } from "../ui/chat/chat-input";
import { toast } from "sonner";
import ButtonWithTooltip from "../button-with-tooltip";

interface ChatBottombarProps {
  handleInputChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  handleSubmit: (
    e: React.FormEvent<HTMLFormElement>,
    chatRequestOptions?: ChatRequestOptions
  ) => void;
  /** Called with fully-formed content when file attachments are present.
   *  Uses append() internally to avoid stale-closure issues. */
  onSubmitMessage?: (content: string) => Promise<void>;
  isLoading: boolean;
  stop: () => void;
  setInput?: React.Dispatch<React.SetStateAction<string>>;
  input: string;
  hasHistory?: boolean;
}

// File types that can be read as plain text and sent to a local LLM
const ACCEPTED_FILE_TYPES = [
  ".txt", ".md", ".markdown", ".csv", ".json", ".xml", ".yaml", ".yml",
  ".html", ".htm", ".css", ".js", ".ts", ".jsx", ".tsx", ".py", ".java",
  ".c", ".cpp", ".h", ".hpp", ".cs", ".go", ".rs", ".rb", ".php", ".sh",
  ".bat", ".sql", ".r", ".swift", ".kt", ".scala", ".log", ".ini", ".env",
  ".toml", ".tex", ".rst",
].join(",");

const MAX_FILE_CHARS = 30_000; // ~7500 tokens, safe for most small models

async function extractTextFromFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target?.result as string ?? "");
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsText(file);
  });
}

interface AttachedFile {
  name: string;
  content: string;
  truncated: boolean;
}

export default function ChatBottombar({
  input,
  handleInputChange,
  handleSubmit,
  onSubmitMessage,
  isLoading,
  stop,
  setInput,
  hasHistory = false,
}: ChatBottombarProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const base64Images = useChatStore((state) => state.base64Images);
  const setBase64Images = useChatStore((state) => state.setBase64Images);
  const selectedModel = useChatStore((state) => state.selectedModel);
  const searchEnabled = useChatStore((state) => state.searchEnabled);
  const setSearchEnabled = useChatStore((state) => state.setSearchEnabled);
  const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);
  const [hasExpandedPermanently, setHasExpandedPermanently] = useState(hasHistory);

  const hasAttachments = attachedFiles.length > 0 || (base64Images?.length ?? 0) > 0;
  const expandComposer = hasExpandedPermanently || hasHistory || isLoading;

  useEffect(() => {
    if (hasHistory) {
      setHasExpandedPermanently(true);
    }
  }, [hasHistory]);

  const handleKeyPress = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSubmitWithFiles(e as unknown as React.FormEvent<HTMLFormElement>);
    }
  };

  useEffect(() => {
    if (inputRef.current) inputRef.current.focus();
  }, [inputRef]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;

    for (const file of files) {
      if (file.size > 5 * 1024 * 1024) {
        toast.error(`${file.name} is too large (max 5 MB)`);
        continue;
      }
      try {
        let content = await extractTextFromFile(file);
        const truncated = content.length > MAX_FILE_CHARS;
        if (truncated) content = content.slice(0, MAX_FILE_CHARS);
        setAttachedFiles((prev) => [...prev, { name: file.name, content, truncated }]);
        if (truncated) toast.warning(`${file.name} was truncated to fit the model's context window`);
        else toast.success(`${file.name} attached`);
      } catch {
        toast.error(`Could not read ${file.name}`);
      }
    }
    // Reset so the same file can be re-attached
    e.target.value = "";
  };

  const removeFile = (index: number) => {
    setAttachedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  // Handle /calc slash command
  const handleSlashCommand = async (text: string): Promise<boolean> => {
    const calcMatch = text.match(/^\/calc\s+(.+)$/i);
    if (!calcMatch) return false;

    const expression = calcMatch[1].trim();
    try {
      const res = await fetch("/api/tools/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expression }),
      });
      const data = await res.json();
      if (data.error) {
        toast.error(`Calc error: ${data.error}`);
      } else {
        // Inject result as a message without calling the LLM
        if (onSubmitMessage) {
          await onSubmitMessage(`/calc ${expression}\n\n**Result:** \`${data.result}\``);
        }
      }
    } catch {
      toast.error("Calculator request failed");
    }
    if (setInput) setInput("");
    return true;
  };

  // Inject file contents into the prompt before submitting.
  // When files are attached we call onSubmitMessage() which uses append() directly,
  // completely avoiding the stale-closure bug where handleSubmit would read the
  // old input value no matter when it was called.
  const handleSubmitWithFiles = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (input.trim().length > 0 || hasAttachments) {
      setHasExpandedPermanently(true);
    }

    // Check for slash commands first
    if (input.trim() && (await handleSlashCommand(input.trim()))) return;

    if (!attachedFiles.length) {
      handleSubmit(e);
      return;
    }

    const fileContext = attachedFiles
      .map(
        (f) =>
          `### File: ${f.name}${f.truncated ? " (truncated)" : ""}\n\`\`\`\n${f.content}\n\`\`\``
      )
      .join("\n\n");
    const enrichedPrompt = input.trim()
      ? `${fileContext}\n\n${input}`.trim()
      : fileContext;

    setAttachedFiles([]);

    if (onSubmitMessage) {
      onSubmitMessage(enrichedPrompt);
    }
  };

  return (
    <div className="px-3 pb-3 flex justify-center w-full items-center relative">
      <AnimatePresence initial={false}>
        <form
          onSubmit={handleSubmitWithFiles}
          className={`chat-input-wrapper w-full items-center flex flex-col rounded-xl overflow-hidden transition-all duration-500 ease-in-out ${
            expandComposer
              ? "max-w-full border-border/55 bg-gradient-to-b from-card/90 to-card/70 shadow-[0_14px_36px_hsl(0_0%_0%_/_0.26)]"
              : "max-w-[900px] border-border/40 bg-card/72 shadow-[0_6px_20px_hsl(0_0%_0%_/_0.14)]"
          }`}
        >
          <ChatInput
            value={input}
            ref={inputRef}
            onKeyDown={handleKeyPress}
            onChange={handleInputChange}
            name="message"
            placeholder="Enter your prompt here"
            className="w-full max-h-36 px-3.5 py-3 border-0 shadow-none bg-transparent rounded-none text-[13px] placeholder:text-muted-foreground/60 focus-visible:outline-none focus-visible:ring-0 disabled:cursor-not-allowed resize-none"
          />

          <div className="flex w-full items-center px-2 py-1">
            {isLoading ? (
              <div className="flex w-full justify-between">
                <div className="flex gap-2 items-center">
                  <MultiImagePicker disabled onImagesPick={setBase64Images} />
                  <Button className="shrink-0 rounded-full" variant="ghost" size="icon" type="button" disabled>
                    <Paperclip className="w-3.5 h-3.5" />
                  </Button>
                  <div className="hidden sm:flex items-center gap-1.5 rounded-full border border-blue-500/25 bg-blue-500/10 px-2 py-1 text-[11px] text-blue-500">
                    <motion.span
                      className="inline-block h-1.5 w-1.5 rounded-full bg-blue-500"
                      animate={{ opacity: [0.3, 1, 0.3], scale: [1, 1.2, 1] }}
                      transition={{ duration: 1.2, repeat: Infinity }}
                    />
                    <span className="font-medium">Live</span>
                  </div>
                </div>
                <Button
                  className="shrink-0 rounded-full"
                  variant="ghost"
                  size="icon"
                  type="button"
                  onClick={() => stop()}
                >
                  <StopIcon className="w-4.5 h-4.5" />
                </Button>
              </div>
            ) : (
              <div className="flex w-full justify-between">
                <div className="flex gap-0.5 items-center">
                  <MultiImagePicker disabled={isLoading} onImagesPick={setBase64Images} />

                  {/* File upload button */}
                  <ButtonWithTooltip side="top" toolTipText="Attach file (txt, pdf, code, csv…)">
                    <Button
                      className="shrink-0 rounded-full"
                      variant="ghost"
                      size="icon"
                      type="button"
                      disabled={isLoading}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                    </Button>
                  </ButtonWithTooltip>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={ACCEPTED_FILE_TYPES}
                    multiple
                    className="hidden"
                    onChange={handleFileChange}
                  />

                  {/* Web search toggle */}
                  <ButtonWithTooltip side="top" toolTipText={searchEnabled ? "Web search ON" : "Web search OFF"}>
                    <Button
                      className={`shrink-0 rounded-full ${searchEnabled ? 'text-blue-500 bg-blue-500/10' : ''}`}
                      variant="ghost"
                      size="icon"
                      type="button"
                      disabled={isLoading}
                      onClick={() => setSearchEnabled(!searchEnabled)}
                    >
                      <Globe className="w-3.5 h-3.5" />
                    </Button>
                  </ButtonWithTooltip>
                </div>

                <Button
                  className="shrink-0 rounded-full"
                  variant="ghost"
                  size="icon"
                  type="submit"
                  disabled={isLoading || (!input.trim() && !attachedFiles.length) || !selectedModel}
                >
                  <SendHorizonal className="w-4.5 h-4.5" />
                </Button>
              </div>
            )}
          </div>

          {/* Attached files preview */}
          {attachedFiles.length > 0 && (
            <div className="w-full flex px-2 pb-2 gap-2 flex-wrap">
              {attachedFiles.map((file, index) => (
                <div
                  key={index}
                  className="relative flex items-center gap-1.5 bg-muted/50 border rounded-md px-2 py-1 text-xs max-w-[180px]"
                >
                  <FileText className="w-3 h-3 shrink-0 text-muted-foreground" />
                  <span className="truncate text-muted-foreground">{file.name}</span>
                  {file.truncated && (
                    <span className="text-yellow-500 shrink-0">⚠</span>
                  )}
                  <button
                    type="button"
                    onClick={() => removeFile(index)}
                    className="shrink-0 ml-1 text-muted-foreground hover:text-foreground"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Attached images preview */}
          {base64Images && (
            <div className="w-full flex px-2 pb-2 gap-2">
              {base64Images.map((image, index) => (
                <div
                  key={index}
                  className="relative bg-muted-foreground/20 flex w-fit flex-col gap-2 p-1 border-t border-x rounded-md"
                >
                  <Image
                    src={image}
                    width={20}
                    height={20}
                    className="h-auto rounded-md w-auto max-w-[100px] max-h-[100px]"
                    alt=""
                  />
                  <Button
                    onClick={() => {
                      setBase64Images(base64Images.filter((_, i) => i !== index));
                    }}
                    size="icon"
                    className="absolute -top-1.5 -right-1.5 text-white cursor-pointer bg-red-500 hover:bg-red-600 w-4 h-4 rounded-full flex items-center justify-center"
                  >
                    <Cross2Icon className="w-3 h-3" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </form>
      </AnimatePresence>
    </div>
  );
}
