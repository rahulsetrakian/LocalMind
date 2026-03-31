"use client";

import Link from "next/link";
import { MoreHorizontal, SquarePen, Trash2, MessageSquare, Search, Cpu, Bot } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { Message } from "ai/react";
import Image from "next/image";
import { Suspense, useEffect, useState } from "react";
import SidebarSkeleton from "./sidebar-skeleton";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import UserSettings from "./user-settings";
import { ScrollArea, Scrollbar } from "@radix-ui/react-scroll-area";
import PullModel from "./pull-model";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { TrashIcon } from "@radix-ui/react-icons";
import { useRouter } from "next/navigation";
import useChatStore from "@/app/hooks/useChatStore";

interface SidebarProps {
  isCollapsed: boolean;
  messages: Message[];
  onClick?: () => void;
  isMobile: boolean;
  chatId: string;
  closeSidebar?: () => void;
}

export function Sidebar({
  messages,
  isCollapsed,
  isMobile,
  chatId,
  closeSidebar,
}: SidebarProps) {
  const router = useRouter();

  const chats = useChatStore((state) => state.chats);
  const handleDelete = useChatStore((state) => state.handleDelete);
  const agentMode = useChatStore((state) => state.agentMode);
  const setAgentMode = useChatStore((state) => state.setAgentMode);

  const MODES = [
    { value: "normal" as const, label: "Normal", icon: <MessageSquare className="w-3.5 h-3.5" /> },
    { value: "research" as const, label: "Research", icon: <Search className="w-3.5 h-3.5" /> },
    { value: "code" as const, label: "Code", icon: <Cpu className="w-3.5 h-3.5" /> },
    { value: "agent" as const, label: "Agent", icon: <Bot className="w-3.5 h-3.5" /> },
  ];

  return (
    <div
      data-collapsed={isCollapsed}
      className="relative justify-between group bg-background/70 backdrop-blur-xl border border-border/30 rounded-2xl flex flex-col h-full gap-2 p-2.5 sm:p-3 overflow-hidden"
    >
      {/* Top fixed section (New Chat & Mode) */}
      <div className="flex flex-col shrink-0">
        {/* New Chat Button */}
        <Button
          onClick={() => {
            router.push("/");
            if (closeSidebar) closeSidebar();
          }}
          variant="outline"
          className="flex justify-between w-full h-10 mb-4 rounded-xl border-border/60 bg-card/40 hover:bg-primary/5 hover:text-primary hover:border-primary/30 transition-all font-medium"
        >
          <div className="flex gap-2 items-center">
            {!isCollapsed && !isMobile && (
              <Image
                src="/localmind.png"
                alt="LocalMind"
                width={20}
                height={20}
                className="dark:invert opacity-80"
              />
            )}
            <span className="text-sm">New chat</span>
          </div>
          <SquarePen className="w-4 h-4 opacity-70" />
        </Button>

        {/* Mode selector */}
        {!isCollapsed && !isMobile && (
          <div className="flex flex-col mb-4">
            <p className="px-2 text-[11px] font-semibold text-muted-foreground/70 tracking-wider uppercase mb-2">Mode</p>
            <div className="grid grid-cols-2 gap-1 p-1 bg-muted/45 rounded-xl border border-border/30">
              {MODES.map((mode) => {
                const isActive = agentMode === mode.value;
                return (
                  <button
                    key={mode.value}
                    onClick={() => setAgentMode(mode.value)}
                    className={cn(
                      "flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-xs font-medium transition-all",
                      isActive
                        ? "bg-background text-foreground shadow-sm ring-1 ring-black/5 dark:ring-white/5"
                        : "text-muted-foreground hover:text-foreground hover:bg-muted/80"
                    )}
                  >
                    <span className={isActive ? "text-primary" : "opacity-70"}>{mode.icon}</span>
                    {mode.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Scrollable conversation list */}
      <div className="flex flex-col flex-1 overflow-y-auto overflow-x-hidden sleek-scrollbar pl-1 pr-2 pb-2">
        <div className="flex flex-col gap-1">
          <p className="px-1 text-[11px] font-semibold text-muted-foreground/70 tracking-wider uppercase mb-1 mt-2">Conversations</p>
          <Suspense fallback={<div className="p-4 text-xs text-muted-foreground text-center animate-pulse">Loading...</div>}>
            {chats &&
              Object.entries(chats)
                .sort(
                  ([, a], [, b]) =>
                    new Date(b.createdAt).getTime() -
                    new Date(a.createdAt).getTime()
                )
                .map(([id, chat]) => {
                  const isActive = id === chatId;
                  return (
                  <Link
                    key={id}
                    href={`/c/${id}`}
                    className={cn(
                      "group flex justify-between items-center w-full px-3 py-2.5 rounded-xl transition-all border border-transparent",
                      isActive
                        ? "bg-primary/10 text-primary font-medium border-primary/20 shadow-sm"
                        : "text-foreground hover:bg-muted/60"
                    )}
                  >
                    <div className="flex min-w-0 gap-2.5 items-center overflow-hidden pr-2">
                      <MessageSquare className={cn("w-4 h-4 shrink-0", isActive ? "text-primary" : "text-muted-foreground/60 group-hover:text-muted-foreground")} />
                      <span className="text-sm truncate leading-tight">
                        {chat.title ||
                          (chat.messages.length > 0
                            ? chat.messages[0].content.slice(0, 50)
                            : "New Chat")}
                      </span>
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          className={cn(
                            "h-7 w-7 p-0 rounded-md flex justify-end items-center transition-all",
                            isActive
                              ? "opacity-100"
                              : "opacity-0 group-hover:opacity-100"
                          )}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <MoreHorizontal size={15} className="shrink-0" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent className=" ">
                        <Dialog>
                          <DialogTrigger asChild>
                            <Button
                              variant="ghost"
                              className="w-full flex gap-2 hover:text-red-500 text-red-500 justify-start items-center"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <Trash2 className="shrink-0 w-4 h-4" />
                              Delete chat
                            </Button>
                          </DialogTrigger>
                          <DialogContent>
                            <DialogHeader className="space-y-4">
                              <DialogTitle>Delete chat?</DialogTitle>
                              <DialogDescription>
                                Are you sure you want to delete this chat? This
                                action cannot be undone.
                              </DialogDescription>
                              <div className="flex justify-end gap-2">
                                <Button variant="outline">Cancel</Button>
                                <Button
                                  variant="destructive"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDelete(id);
                                    router.push("/");
                                  }}
                                >
                                  Delete
                                </Button>
                              </div>
                            </DialogHeader>
                          </DialogContent>
                        </Dialog>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </Link>
                  );
                })}
          </Suspense>
        </div>
      </div>

      <div className="justify-end px-2 py-2 w-full border-t border-border/40 mt-1">
        <UserSettings />
      </div>
    </div>
  );
}
