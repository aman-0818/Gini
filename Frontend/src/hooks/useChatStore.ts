import { create } from 'zustand';
import type { Chat, Message, StreamingStatus, ChatMode, UploadedDocument } from '@/types/chat';

interface ChatState {
  chats: Chat[];
  currentChatId: string | null;
  messages: Message[];
  streamingStatus: StreamingStatus;
  streamingContent: string;
  chatMode: ChatMode;
  attachedDocuments: UploadedDocument[];
  presentationTheme: string;
  slideCount: number;

  // Actions
  setChats: (chats: Chat[]) => void;
  setCurrentChat: (chatId: string | null) => void;
  setMessages: (messages: Message[]) => void;
  addMessage: (message: Message) => void;
  updateLastMessage: (content: string) => void;
  updateMessage: (messageId: string, updates: Partial<Message>) => void;
  setStreamingStatus: (status: StreamingStatus) => void;
  setStreamingContent: (content: string) => void;
  appendStreamingContent: (chunk: string) => void;
  createChat: (chat: Chat) => void;
  updateChatTitle: (chatId: string, title: string) => void;
  removeChat: (chatId: string) => void;
  setChatMode: (mode: ChatMode) => void;
  setPresentationTheme: (theme: string) => void;
  setSlideCount: (count: number) => void;
  addDocument: (doc: UploadedDocument) => void;
  removeDocument: (docId: number) => void;
  clearDocuments: () => void;
}

export const useChatStore = create<ChatState>((set) => ({
  chats: [],
  currentChatId: null,
  messages: [],
  streamingStatus: 'idle',
  streamingContent: '',
  chatMode: 'general',
  attachedDocuments: [],
  presentationTheme: '',
  slideCount: 10,

  setChats: (chats) => set({ chats }),

  setCurrentChat: (chatId) =>
    set({
      currentChatId: chatId,
      streamingStatus: 'idle',
      streamingContent: '',
    }),

  setMessages: (messages) => set({ messages }),

  addMessage: (message) =>
    set((state) => ({ messages: [...state.messages, message] })),

  updateLastMessage: (content) =>
    set((state) => {
      const messages = [...state.messages];
      if (messages.length > 0) {
        messages[messages.length - 1] = { ...messages[messages.length - 1], content };
      }
      return { messages };
    }),

  setStreamingStatus: (status) => set({ streamingStatus: status }),
  setStreamingContent: (content) => set({ streamingContent: content }),
  appendStreamingContent: (chunk) =>
    set((state) => ({ streamingContent: state.streamingContent + chunk })),

  createChat: (chat) =>
    set((state) => ({
      chats: [chat, ...state.chats],
      currentChatId: chat.id,
    })),

  updateChatTitle: (chatId, title) =>
    set((state) => ({
      chats: state.chats.map((c) => (c.id === chatId ? { ...c, title } : c)),
    })),

  removeChat: (chatId) =>
    set((state) => ({
      chats: state.chats.filter((c) => c.id !== chatId),
      currentChatId: state.currentChatId === chatId ? null : state.currentChatId,
      messages: state.currentChatId === chatId ? [] : state.messages,
    })),

  updateMessage: (messageId, updates) =>
    set((state) => ({
      messages: state.messages.map((m) => m.id === messageId ? { ...m, ...updates } : m),
    })),

  setChatMode: (mode) => set({ chatMode: mode }),
  setPresentationTheme: (theme) => set({ presentationTheme: theme }),
  setSlideCount: (count) => set({ slideCount: count }),

  addDocument: (doc) =>
    set((state) => ({
      attachedDocuments: [...state.attachedDocuments, doc],
    })),

  removeDocument: (docId) =>
    set((state) => ({
      attachedDocuments: state.attachedDocuments.filter((d) => d.id !== docId),
    })),

  clearDocuments: () => set({ attachedDocuments: [] }),
}));
