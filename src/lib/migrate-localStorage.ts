/**
 * One-time migration: copy chats from localStorage into SQLite.
 * Non-destructive — localStorage is preserved as a backup.
 */

const MIGRATED_FLAG = "localmind-migrated";

interface LegacyChat {
  messages: { id: string; role: string; content: string }[];
  createdAt: string;
  title?: string;
}

interface LegacyState {
  chats?: Record<string, LegacyChat>;
  selectedModel?: string;
  userName?: string;
  systemPrompt?: string;
}

export async function migrateLocalStorageToSqlite(): Promise<boolean> {
  if (typeof window === "undefined") return false;

  // Already migrated
  if (localStorage.getItem(MIGRATED_FLAG)) return false;

  const raw = localStorage.getItem("localmind-state");
  if (!raw) {
    localStorage.setItem(MIGRATED_FLAG, "true");
    return false;
  }

  let state: LegacyState;
  try {
    const parsed = JSON.parse(raw);
    // Zustand persist wraps in { state, version }
    state = parsed.state ?? parsed;
  } catch {
    console.warn("Could not parse legacy localStorage state");
    localStorage.setItem(MIGRATED_FLAG, "true");
    return false;
  }

  const chats = state.chats;
  if (!chats || Object.keys(chats).length === 0) {
    localStorage.setItem(MIGRATED_FLAG, "true");
    return false;
  }

  console.log(
    `[LocalMind] Migrating ${Object.keys(chats).length} chats from localStorage to SQLite...`
  );

  let migrated = 0;

  for (const [id, chat] of Object.entries(chats)) {
    try {
      // Create the chat
      await fetch("/api/db/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          title: chat.title || null,
          created_at: chat.createdAt,
        }),
      });

      // Save messages in batch
      if (chat.messages?.length) {
        await fetch("/api/db/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatId: id,
            messages: chat.messages.map((m) => ({
              id: m.id,
              role: m.role,
              content: m.content,
            })),
          }),
        });
      }

      migrated++;
    } catch (err) {
      console.error(`[LocalMind] Failed to migrate chat ${id}:`, err);
    }
  }

  // Migrate user preferences to individual keys
  if (state.selectedModel) {
    localStorage.setItem("localmind-selectedModel", state.selectedModel);
  }
  if (state.userName) {
    localStorage.setItem("localmind-userName", state.userName);
  }
  if (state.systemPrompt) {
    localStorage.setItem("localmind-systemPrompt", state.systemPrompt);
  }

  // Mark as migrated (keep original data as backup)
  localStorage.setItem(MIGRATED_FLAG, "true");

  console.log(
    `[LocalMind] Migration complete. ${migrated}/${Object.keys(chats).length} chats imported. localStorage preserved as backup.`
  );

  return migrated > 0;
}
