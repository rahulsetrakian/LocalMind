import * as React from "react";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

interface ChatInputProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

const ChatInput = React.forwardRef<HTMLTextAreaElement, ChatInputProps>(
  ({ className, onInput, value, ...props }, forwardedRef) => {
    const localRef = React.useRef<HTMLTextAreaElement | null>(null);

    const autoSize = (node: HTMLTextAreaElement | null) => {
      if (!node) return;
      node.style.height = "0px";
      node.style.height = `${Math.min(node.scrollHeight, 260)}px`;
    };

    const handleRef = (node: HTMLTextAreaElement | null) => {
      localRef.current = node;
      if (node) {
        autoSize(node);

        if (typeof forwardedRef === "function") {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      }
    };

    React.useEffect(() => {
      autoSize(localRef.current);
    }, [value]);

    const handleInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
      autoSize(e.currentTarget);
      onInput?.(e);
    };

    return (
      <Textarea
        autoComplete="off"
        ref={handleRef}
        name="message"
        rows={1}
        value={value}
        onInput={handleInput}
        className={cn(
          "px-3.5 py-2.5 min-h-[75px] max-h-[260px] text-[13px] leading-5 placeholder:text-muted-foreground/70 disabled:cursor-not-allowed disabled:opacity-50 w-full rounded-md",
          className
        )}
        {...props}
      />
    );
  }
);

ChatInput.displayName = "ChatInput";

export { ChatInput };
