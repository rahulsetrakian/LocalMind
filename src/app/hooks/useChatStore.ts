import { Message, generateId } from "ai";
import { create } from "zustand";
import { RagChunk, RagDocument } from "@/lib/rag";

export interface ChatSession {
  id: string;
  messages: Message[];
  createdAt: string;
  title?: string;
  model?: string;
  agentMode?: "normal" | "research" | "code" | "agent";
}

interface State {
  base64Images: string[] | null;
  chats: Record<string, ChatSession>;
  currentChatId: string | null;
  selectedModel: string | null;
  userName: string;
  systemPrompt: string;
  isDownloading: boolean;
  downloadProgress: number;
  downloadingModel: string | null;
  // RAG — in-memory only
  ragDocuments: RagDocument[];
  ragChunks: RagChunk[];
  // Feature flags
  searchEnabled: boolean;
  showThinking: boolean;
  agentMode: "normal" | "research" | "code" | "agent";
  // Loading state
  chatsLoaded: boolean;
}

interface Actions {
  setBase64Images: (base64Images: string[] | null) => void;
  setCurrentChatId: (chatId: string) => void;
  setSelectedModel: (selectedModel: string) => void;
  getChatById: (chatId: string) => ChatSession | undefined;
  getMessagesById: (chatId: string) => Message[];
  saveMessages: (chatId: string, messages: Message[]) => void;
  handleDelete: (chatId: string, messageId?: string) => void;
  setUserName: (userName: string) => void;
  setSystemPrompt: (prompt: string) => void;
  setChatTitle: (chatId: string, title: string) => void;
  clearAllChats: () => void;
  startDownload: (modelName: string) => void;
  stopDownload: () => void;
  setDownloadProgress: (progress: number) => void;
  addRagDocument: (doc: RagDocument, chunks: RagChunk[]) => void;
  removeRagDocument: (docId: string) => void;
  clearRagDocuments: () => void;
  loadChats: () => Promise<void>;
  setSearchEnabled: (enabled: boolean) => void;
  setShowThinking: (show: boolean) => void;
  setAgentMode: (mode: "normal" | "research" | "code" | "agent") => void;
}

// ── API helpers ─────────────────────────────────────────────────

async function apiSaveChat(chat: {
  id: string;
  title?: string;
  model?: string;
  agent_mode?: string;
  created_at?: string;
}) {
  await fetch("/api/db/chats", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(chat),
  });
}

async function apiSaveMessages(
  chatId: string,
  messages: { id: string; role: string; content: string }[]
) {
  await fetch("/api/db/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chatId, messages }),
  });
}

async function apiDeleteChat(chatId: string) {
  await fetch(`/api/db/chats?id=${chatId}`, { method: "DELETE" });
}

async function apiDeleteMessage(messageId: string) {
  await fetch(`/api/db/messages?messageId=${messageId}`, { method: "DELETE" });
}

async function apiClearAllChats() {
  await fetch("/api/db/chats?all=true", { method: "DELETE" });
}

// ────────────────────────────────────────────────────────────────

const useChatStore = create<State & Actions>()((set, get) => ({
  base64Images: null,
  chats: {},
  currentChatId: null,
  selectedModel: null,
  userName: "Anonymous",
  systemPrompt: "",
  isDownloading: false,
  downloadProgress: 0,
  downloadingModel: null,
  ragDocuments: [],
  ragChunks: [],
  searchEnabled: false,
  showThinking: true,
  agentMode: "normal" as const,
  chatsLoaded: false,

  setBase64Images: (base64Images) => set({ base64Images }),
  setUserName: (userName) => {
    set({ userName });
    if (typeof window !== "undefined") {
      localStorage.setItem("localmind-userName", userName);
    }
  },
  setSystemPrompt: (systemPrompt) => {
    set({ systemPrompt });
    if (typeof window !== "undefined") {
      localStorage.setItem("localmind-systemPrompt", systemPrompt);
    }
  },

  setCurrentChatId: (chatId) => {
    set((state) => {
      const chat = state.chats[chatId];
      if (chat && chat.agentMode) {
        return { currentChatId: chatId, agentMode: chat.agentMode };
      }
      return { currentChatId: chatId };
    });
  },
  setSelectedModel: (selectedModel) => {
    set({ selectedModel });
    if (typeof window !== "undefined") {
      localStorage.setItem("localmind-selectedModel", selectedModel);
    }
  },

  setChatTitle: (chatId, title) => {
    set((state) => {
      const chat = state.chats[chatId];
      if (!chat) return state;
      return {
        chats: {
          ...state.chats,
          [chatId]: { ...chat, title },
        },
      };
    });
    // Persist to SQLite
    apiSaveChat({ id: chatId, title });
  },

  clearAllChats: () => {
    set({ chats: {} });
    apiClearAllChats();
  },

  getChatById: (chatId) => {
    const state = get();
    return state.chats[chatId];
  },
  getMessagesById: (chatId) => {
    const state = get();
    return state.chats[chatId]?.messages || [];
  },

  saveMessages: (chatId, messages) => {
    set((state) => {
      const existingChat = state.chats[chatId];
      return {
        chats: {
          ...state.chats,
          [chatId]: {
            id: chatId,
            messages: [...messages],
            createdAt: existingChat?.createdAt || new Date().toISOString(),
            title: existingChat?.title,
          },
        },
      };
    });

    // Persist to SQLite in background
    const chat = get().chats[chatId];
    if (chat) {
      apiSaveChat({
        id: chatId,
        title: chat.title,
        created_at: chat.createdAt,
      });
      apiSaveMessages(
        chatId,
        messages.map((m) => {
          // Extract thinking content exactly as we do in the UI so it can be saved to SQLite
          const contentStr = typeof m.content === 'string' ? m.content : '';
          const thinkMatch = contentStr.match(/<think>([\s\S]*?)(?:<\/think>|$)/);
          const thinkingContent = thinkMatch 
            ? thinkMatch[1] 
            : (m.annotations?.find(a => (a as any).type === 'reasoning') as any)?.text || (m as any).reasoning || '';

          return {
            id: m.id,
            role: m.role,
            content: m.content,
            thinkingContent,
          };
        })
      );
    }
  },

  handleDelete: (chatId, messageId) => {
    set((state) => {
      const chat = state.chats[chatId];
      if (!chat) return state;

      if (messageId) {
        const updatedMessages = chat.messages.filter(
          (message) => message.id !== messageId
        );
        apiDeleteMessage(messageId);
        return {
          chats: {
            ...state.chats,
            [chatId]: { ...chat, messages: updatedMessages },
          },
        };
      }

      const { [chatId]: _, ...remainingChats } = state.chats;
      apiDeleteChat(chatId);
      return { chats: remainingChats };
    });
  },

  startDownload: (modelName) =>
    set({ isDownloading: true, downloadingModel: modelName, downloadProgress: 0 }),
  stopDownload: () =>
    set({ isDownloading: false, downloadingModel: null, downloadProgress: 0 }),
  setDownloadProgress: (progress) => set({ downloadProgress: progress }),

  addRagDocument: (doc, chunks) =>
    set((state) => ({
      ragDocuments: [...state.ragDocuments, doc],
      ragChunks: [...state.ragChunks, ...chunks],
    })),
  removeRagDocument: (docId) =>
    set((state) => ({
      ragDocuments: state.ragDocuments.filter((d) => d.id !== docId),
      ragChunks: state.ragChunks.filter((c) => c.docId !== docId),
    })),
  clearRagDocuments: () => set({ ragDocuments: [], ragChunks: [] }),

  // Feature flags
  setSearchEnabled: (enabled) => set({ searchEnabled: enabled }),
  setShowThinking: (show) => set({ showThinking: show }),
  setAgentMode: (mode) => {
    set((state) => {
      const chatId = state.currentChatId;
      if (chatId) {
        const chat = state.chats[chatId];
        if (chat) {
          // Fire and forget save to DB
          apiSaveChat({ id: chatId, agent_mode: mode });
          return {
            agentMode: mode,
            chats: {
              ...state.chats,
              [chatId]: { ...chat, agentMode: mode },
            },
          };
        }
      }
      return { agentMode: mode };
    });
  },

  // Load chats from SQLite on mount — single bulk API call
  loadChats: async () => {
    try {
      // Load user preferences from localStorage (lightweight settings)
      if (typeof window !== "undefined") {
        const savedModel = localStorage.getItem("localmind-selectedModel");
        const savedUser = localStorage.getItem("localmind-userName");
        const savedPrompt = localStorage.getItem("localmind-systemPrompt");
        if (savedModel) set({ selectedModel: savedModel });
        if (savedUser) set({ userName: savedUser });
        if (savedPrompt) set({ systemPrompt: savedPrompt });
      }

      // Single API call — fetches all chats + all messages in 2 SQL queries
      const res = await fetch("/api/db/chats?include=messages");
      if (!res.ok) {
        set({ chatsLoaded: true });
        return;
      }
      const dbChats = await res.json();

      const chats: Record<string, ChatSession> = {};
      for (const c of dbChats) {
        chats[c.id] = {
          id: c.id,
          title: c.title ?? undefined,
          model: c.model ?? undefined,
          agentMode: c.agent_mode ?? "normal",
          createdAt: c.created_at,
          messages: (c.messages ?? []).map((m: { id: string; role: string; content: string; thinking_content?: string }) => ({
            id: m.id,
            role: m.role as "user" | "assistant" | "system" | "data",
            content: m.content,
            reasoning: m.thinking_content || undefined, // Re-inject reasoning so UI picks it up!
          })),
        };
      }

      set({ chats, chatsLoaded: true });
    } catch (err) {
      console.error("Failed to load chats from SQLite:", err);
      set({ chatsLoaded: true });
    }
  },
}));

export default useChatStore;