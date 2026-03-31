"use client";

import { ChatLayout } from "@/components/chat/chat-layout";
import React, { useEffect } from "react";
import { notFound } from "next/navigation";
import useChatStore from "@/app/hooks/useChatStore";
import { migrateLocalStorageToSqlite } from "@/lib/migrate-localStorage";

export default function Page({ params }: { params: { id: string } }) {
  const id = params.id;

  const getChatById = useChatStore((state) => state.getChatById);
  const chatsLoaded = useChatStore((state) => state.chatsLoaded);
  const loadChats = useChatStore((state) => state.loadChats);
  const chat = getChatById(id);

  useEffect(() => {
    if (!chatsLoaded) {
      (async () => {
        await migrateLocalStorageToSqlite();
        await loadChats();
      })();
    }
  }, [chatsLoaded, loadChats]);

  if (!chatsLoaded) {
    return (
      <main className="flex h-[calc(100dvh)] w-full items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
          <p className="text-sm font-medium text-muted-foreground/70 animate-pulse">Loading chat...</p>
        </div>
      </main>
    );
  }

  if (!chat) {
    return notFound();
  }

  return (
    <main className="flex h-[calc(100dvh)] flex-col items-center ">
      <ChatLayout
        key={id}
        id={id}
        initialMessages={chat.messages}
        navCollapsedSize={10}
        defaultLayout={[14, 86]}
      />
    </main>
  );
}
