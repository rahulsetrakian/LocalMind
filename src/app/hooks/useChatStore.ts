import { CoreMessage, generateId, Message } from "ai";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { RagChunk, RagDocument } from "@/lib/rag";

interface ChatSession {
  messages: Message[];
  createdAt: string;
  title?: string;
}

interface State {
  base64Images: string[] | null;
  chats: Record<string, ChatSession>;
  currentChatId: string | null;
  selectedModel: string | null;
  userName: string | "Anonymous";
  systemPrompt: string;
  isDownloading: boolean;
  downloadProgress: number;
  downloadingModel: string | null;
  // RAG — chunks are kept in-memory only (not persisted)
  ragDocuments: RagDocument[];
  ragChunks: RagChunk[];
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
}

const useChatStore = create<State & Actions>()(
  persist(
    (set, get) => ({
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

      setBase64Images: (base64Images) => set({ base64Images }),
      setUserName: (userName) => set({ userName }),
      setSystemPrompt: (systemPrompt) => set({ systemPrompt }),

      setCurrentChatId: (chatId) => set({ currentChatId: chatId }),
      setSelectedModel: (selectedModel) => set({ selectedModel }),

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
      },

      clearAllChats: () => set({ chats: {} }),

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
                messages: [...messages],
                createdAt: existingChat?.createdAt || new Date().toISOString(),
                title: existingChat?.title,
              },
            },
          };
        });
      },
      handleDelete: (chatId, messageId) => {
        set((state) => {
          const chat = state.chats[chatId];
          if (!chat) return state;

          if (messageId) {
            const updatedMessages = chat.messages.filter(
              (message) => message.id !== messageId
            );
            return {
              chats: {
                ...state.chats,
                [chatId]: { ...chat, messages: updatedMessages },
              },
            };
          }

          const { [chatId]: _, ...remainingChats } = state.chats;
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
    }),
    {
      name: "localmind-state",
      partialize: (state) => ({
        chats: state.chats,
        currentChatId: state.currentChatId,
        selectedModel: state.selectedModel,
        userName: state.userName,
        systemPrompt: state.systemPrompt,
      }),
    }
  )
);

export default useChatStore;