"use client";

import React, { useEffect, useState } from "react";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { cn } from "@/lib/utils";
import { Sidebar } from "../sidebar";
import { Message, useChat } from "ai/react";
import Chat, { ChatProps } from "./chat";
import ChatList from "./chat-list";
import { HamburgerMenuIcon } from "@radix-ui/react-icons";
import useChatStore from "@/app/hooks/useChatStore";
import { migrateLocalStorageToSqlite } from "@/lib/migrate-localStorage";

interface ChatLayoutProps {
  defaultLayout: number[] | undefined;
  defaultCollapsed?: boolean;
  navCollapsedSize: number;
}

type MergedProps = ChatLayoutProps & ChatProps;

export function ChatLayout({
  defaultLayout = [14, 86],
  defaultCollapsed = false,
  navCollapsedSize,
  initialMessages,
  id,
}: MergedProps) {
  const [isCollapsed, setIsCollapsed] = React.useState(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("sidebar:collapsed");
      return saved !== null ? JSON.parse(saved) : defaultCollapsed;
    }
    return defaultCollapsed;
  });
  const [isMobile, setIsMobile] = useState(false);
  const loadChats = useChatStore((state) => state.loadChats);
  const chatsLoaded = useChatStore((state) => state.chatsLoaded);

  // Hydrate chats from SQLite on mount (run migration first if needed)
  useEffect(() => {
    (async () => {
      await migrateLocalStorageToSqlite();
      await loadChats();
    })();
  }, [loadChats]);

  const handleCollapse = () => {
    setIsCollapsed(true);
    localStorage.setItem("sidebar:collapsed", JSON.stringify(true));
    document.cookie = `react-resizable-panels:collapsed=${JSON.stringify(true)}`;
  };

  const handleExpand = () => {
    setIsCollapsed(false);
    localStorage.setItem("sidebar:collapsed", JSON.stringify(false));
    document.cookie = `react-resizable-panels:collapsed=${JSON.stringify(false)}`;
  };

  useEffect(() => {
    const checkScreenWidth = () => {
      setIsMobile(window.innerWidth <= 1023);
    };

    // Initial check
    checkScreenWidth();

    // Event listener for screen width changes
    window.addEventListener("resize", checkScreenWidth);

    // Cleanup the event listener on component unmount
    return () => {
      window.removeEventListener("resize", checkScreenWidth);
    };
  }, []);

  return (
    <ResizablePanelGroup
      direction="horizontal"
      onLayout={(sizes: number[]) => {
        document.cookie = `react-resizable-panels:layout=${JSON.stringify(
          sizes
        )}`;
      }}
      className="app-shell h-screen items-stretch p-0"
    >
      <ResizablePanel
        defaultSize={defaultLayout[0]}
        collapsedSize={navCollapsedSize}
        collapsible={true}
        minSize={isMobile ? 0 : 12}
        maxSize={isMobile ? 0 : 16}
        onCollapse={handleCollapse}
        onExpand={handleExpand}
        className={cn(
          isCollapsed
            ? "min-w-[50px] md:min-w-[70px] transition-all duration-300 ease-in-out"
            : "hidden md:block"
        )}
      >
        <Sidebar
          isCollapsed={isCollapsed || isMobile}
          messages={initialMessages}
          isMobile={isMobile}
          chatId={id}
        />
      </ResizablePanel>
      <ResizableHandle className={cn("hidden md:flex mx-0")} withHandle />
      <ResizablePanel
        className="h-full w-full flex justify-start"
        defaultSize={defaultLayout[1]}
      >
        <div className="h-full w-full">
          <Chat id={id} initialMessages={initialMessages} isMobile={isMobile} />
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
