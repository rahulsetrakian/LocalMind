"use client";

import React, { useEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import { motion, AnimatePresence } from "framer-motion";
import { Cross2Icon, StopIcon } from "@radix-ui/react-icons";
import { Paperclip, SendHorizonal, FileText, X } from "lucide-react";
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
}: ChatBottombarProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const base64Images = useChatStore((state) => state.base64Images);
  const setBase64Images = useChatStore((state) => state.setBase64Images);
  const selectedModel = useChatStore((state) => state.selectedModel);
  const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);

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

  // Inject file contents into the prompt before submitting.
  // When files are attached we call onSubmitMessage() which uses append() directly,
  // completely avoiding the stale-closure bug where handleSubmit would read the
  // old input value no matter when it was called.
  const handleSubmitWithFiles = (e: React.FormEvent<HTMLFormElement>) => {
    if (!attachedFiles.length) {
      handleSubmit(e);
      return;
    }

    e.preventDefault();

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
    <div className="px-4 pb-7 flex justify-between w-full items-center relative">
      <AnimatePresence initial={false}>
        <form
          onSubmit={handleSubmitWithFiles}
          className="chat-input-wrapper w-full items-center flex flex-col bg-accent dark:bg-card rounded-[var(--radius)]"
        >
          <ChatInput
            value={input}
            ref={inputRef}
            onKeyDown={handleKeyPress}
            onChange={handleInputChange}
            name="message"
            placeholder="Enter your prompt here"
            className="max-h-40 px-6 pt-6 border-0 shadow-none bg-accent rounded-lg text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-0 disabled:cursor-not-allowed dark:bg-card"
          />

          <div className="flex w-full items-center p-2">
            {isLoading ? (
              <div className="flex w-full justify-between">
                <div className="flex gap-1">
                  <MultiImagePicker disabled onImagesPick={setBase64Images} />
                  <Button className="shrink-0 rounded-full" variant="ghost" size="icon" type="button" disabled>
                    <Paperclip className="w-4 h-4" />
                  </Button>
                </div>
                <Button
                  className="shrink-0 rounded-full"
                  variant="ghost"
                  size="icon"
                  type="submit"
                  onClick={(e) => { e.preventDefault(); stop(); }}
                >
                  <StopIcon className="w-5 h-5" />
                </Button>
              </div>
            ) : (
              <div className="flex w-full justify-between">
                <div className="flex gap-1 items-center">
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
                      <Paperclip className="w-4 h-4" />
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
                </div>

                <Button
                  className="shrink-0 rounded-full"
                  variant="ghost"
                  size="icon"
                  type="submit"
                  disabled={isLoading || (!input.trim() && !attachedFiles.length) || !selectedModel}
                >
                  <SendHorizonal className="w-5 h-5" />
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
