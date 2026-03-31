/**
 * SQLite database singleton using better-sqlite3.
 * Schema is auto-initialised on first import.
 */
import Database from "better-sqlite3";
import path from "path";

const DB_PATH = path.join(process.cwd(), "localmind.db");

let _db: Database.Database | null = null;

function getDb(): Database.Database {
  if (!_db) {
    _db = new Database(DB_PATH);
    _db.pragma("journal_mode = WAL");
    _db.pragma("foreign_keys = ON");
    initSchema(_db);
  }
  return _db;
}

function initSchema(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chats (
      id         TEXT PRIMARY KEY,
      title      TEXT,
      model      TEXT,
      system_prompt TEXT DEFAULT '',
      agent_mode TEXT DEFAULT 'normal',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS messages (
      id               TEXT PRIMARY KEY,
      chat_id          TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      role             TEXT NOT NULL,
      content          TEXT NOT NULL DEFAULT '',
      thinking_content TEXT DEFAULT '',
      tool_calls       TEXT DEFAULT '',
      created_at       TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id);

    CREATE TABLE IF NOT EXISTS agent_memory (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      key        TEXT UNIQUE NOT NULL,
      value      TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tool_history (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id   TEXT,
      tool_name TEXT NOT NULL,
      input     TEXT DEFAULT '',
      output    TEXT DEFAULT '',
      timestamp TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orchestration_evals (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      mode         TEXT NOT NULL,
      chat_id      TEXT,
      query        TEXT NOT NULL DEFAULT '',
      final_output TEXT NOT NULL DEFAULT '',
      pass_fail    TEXT NOT NULL DEFAULT 'pass',
      score        REAL NOT NULL DEFAULT 1.0,
      feedback     TEXT NOT NULL DEFAULT '',
      created_at   TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_orch_evals_mode ON orchestration_evals(mode);

    CREATE TABLE IF NOT EXISTS model_telemetry (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      mode          TEXT NOT NULL,
      step          TEXT NOT NULL,
      model         TEXT NOT NULL,
      duration_ms   INTEGER NOT NULL DEFAULT 0,
      success       INTEGER NOT NULL DEFAULT 1,
      quality_score REAL NOT NULL DEFAULT 1.0,
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_model_telemetry_mode_step ON model_telemetry(mode, step);
    CREATE INDEX IF NOT EXISTS idx_model_telemetry_model ON model_telemetry(model);

    CREATE TABLE IF NOT EXISTS web_knowledge (
      evidence_key  TEXT PRIMARY KEY,
      query         TEXT NOT NULL DEFAULT '',
      title         TEXT NOT NULL DEFAULT '',
      snippet       TEXT NOT NULL DEFAULT '',
      link          TEXT NOT NULL DEFAULT '',
      source        TEXT NOT NULL DEFAULT 'search',
      first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen_at  TEXT NOT NULL DEFAULT (datetime('now')),
      hit_count     INTEGER NOT NULL DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_web_knowledge_last_seen ON web_knowledge(last_seen_at DESC);
    CREATE INDEX IF NOT EXISTS idx_web_knowledge_query ON web_knowledge(query);
  `);

  // Simple auto-migration for the new agent_mode column
  try {
    db.prepare("ALTER TABLE chats ADD COLUMN agent_mode TEXT DEFAULT 'normal'").run();
  } catch (err) {
    // If it throws, it likely already exists
  }
}

// ─── Chat helpers ───────────────────────────────────────────────

export interface DbChat {
  id: string;
  title: string | null;
  model: string | null;
  system_prompt: string;
  agent_mode: string;
  created_at: string;
}

export function listChats(): DbChat[] {
  return getDb()
    .prepare("SELECT * FROM chats ORDER BY created_at DESC")
    .all() as DbChat[];
}

/** Fetch ALL chats with ALL their messages in 2 SQL queries (not N+1). */
export function listChatsWithMessages(): (DbChat & { messages: DbMessage[] })[] {
  const db = getDb();
  const chats = db
    .prepare("SELECT * FROM chats ORDER BY created_at DESC")
    .all() as DbChat[];
  if (!chats.length) return [];

  const allMessages = db
    .prepare("SELECT * FROM messages ORDER BY created_at ASC")
    .all() as DbMessage[];

  // Group messages by chat_id
  const msgMap = new Map<string, DbMessage[]>();
  for (const m of allMessages) {
    const arr = msgMap.get(m.chat_id) ?? [];
    arr.push(m);
    msgMap.set(m.chat_id, arr);
  }

  return chats.map((c) => ({
    ...c,
    messages: msgMap.get(c.id) ?? [],
  }));
}

export function getChat(id: string): DbChat | undefined {
  return getDb().prepare("SELECT * FROM chats WHERE id = ?").get(id) as
    | DbChat
    | undefined;
}

export function upsertChat(chat: {
  id: string;
  title?: string | null;
  model?: string | null;
  system_prompt?: string;
  agent_mode?: string;
  created_at?: string;
}) {
  const db = getDb();
  db.prepare(
    `INSERT INTO chats (id, title, model, system_prompt, agent_mode, created_at)
     VALUES (@id, @title, @model, @system_prompt, @agent_mode, @created_at)
     ON CONFLICT(id) DO UPDATE SET
       title = COALESCE(@title, chats.title),
       model = COALESCE(@model, chats.model),
       system_prompt = COALESCE(@system_prompt, chats.system_prompt),
       agent_mode = COALESCE(@agent_mode, chats.agent_mode)`
  ).run({
    id: chat.id,
    title: chat.title ?? null,
    model: chat.model ?? null,
    system_prompt: chat.system_prompt ?? "",
    agent_mode: chat.agent_mode ?? "normal",
    created_at: chat.created_at ?? new Date().toISOString(),
  });
}

export function deleteChat(id: string) {
  const db = getDb();
  db.prepare("DELETE FROM messages WHERE chat_id = ?").run(id);
  db.prepare("DELETE FROM chats WHERE id = ?").run(id);
}

export function clearAllChats() {
  const db = getDb();
  db.exec("DELETE FROM messages; DELETE FROM chats;");
}

// ─── Message helpers ────────────────────────────────────────────

export interface DbMessage {
  id: string;
  chat_id: string;
  role: string;
  content: string;
  thinking_content: string;
  tool_calls: string;
  created_at: string;
}

export function getMessages(chatId: string): DbMessage[] {
  return getDb()
    .prepare("SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at ASC")
    .all(chatId) as DbMessage[];
}

export function saveMessage(msg: {
  id: string;
  chatId: string;
  role: string;
  content: string;
  thinkingContent?: string;
  toolCalls?: string;
}) {
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO messages (id, chat_id, role, content, thinking_content, tool_calls)
       VALUES (@id, @chatId, @role, @content, @thinkingContent, @toolCalls)`
    )
    .run({
      id: msg.id,
      chatId: msg.chatId,
      role: msg.role,
      content: msg.content,
      thinkingContent: msg.thinkingContent ?? "",
      toolCalls: msg.toolCalls ?? "",
    });
}

export function saveMessagesBatch(
  chatId: string,
  msgs: { id: string; role: string; content: string; thinkingContent?: string }[]
) {
  const db = getDb();
  const insert = db.prepare(
    `INSERT OR REPLACE INTO messages (id, chat_id, role, content, thinking_content)
     VALUES (@id, @chatId, @role, @content, @thinkingContent)`
  );
  const tx = db.transaction(
    (items: { id: string; role: string; content: string; thinkingContent?: string }[]) => {
      for (const m of items) {
        insert.run({ 
          id: m.id, 
          chatId, 
          role: m.role, 
          content: m.content,
          thinkingContent: m.thinkingContent ?? '' 
        });
      }
    }
  );
  tx(msgs);
}

export function deleteMessage(messageId: string) {
  getDb().prepare("DELETE FROM messages WHERE id = ?").run(messageId);
}

// ─── Agent memory helpers ───────────────────────────────────────

export function remember(key: string, value: string) {
  getDb()
    .prepare(
      `INSERT INTO agent_memory (key, value, updated_at)
       VALUES (@key, @value, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = @value, updated_at = datetime('now')`
    )
    .run({ key, value });
}

export function recall(key: string): string | undefined {
  const row = getDb()
    .prepare("SELECT value FROM agent_memory WHERE key = ?")
    .get(key) as { value: string } | undefined;
  return row?.value;
}

export function listMemory(): { key: string; value: string; updated_at: string }[] {
  return getDb()
    .prepare("SELECT key, value, updated_at FROM agent_memory ORDER BY updated_at DESC")
    .all() as { key: string; value: string; updated_at: string }[];
}

// ─── Tool history helpers ───────────────────────────────────────

export function logToolCall(
  chatId: string,
  toolName: string,
  input: string,
  output: string
) {
  getDb()
    .prepare(
      `INSERT INTO tool_history (chat_id, tool_name, input, output)
       VALUES (@chatId, @toolName, @input, @output)`
    )
    .run({ chatId, toolName, input, output });
}

// ─── Orchestration evaluation helpers ───────────────────────────

export function saveOrchestrationEval(eval_: {
  mode: string;
  chatId: string;
  query: string;
  finalOutput: string;
  passFail: string;
  score: number;
  feedback: string;
}) {
  getDb()
    .prepare(
      `INSERT INTO orchestration_evals (mode, chat_id, query, final_output, pass_fail, score, feedback)
       VALUES (@mode, @chatId, @query, @finalOutput, @passFail, @score, @feedback)`
    )
    .run({
      mode: eval_.mode,
      chatId: eval_.chatId,
      query: eval_.query,
      finalOutput: eval_.finalOutput,
      passFail: eval_.passFail,
      score: eval_.score,
      feedback: eval_.feedback,
    });

  // Prune old entries — keep only latest 50 per mode
  getDb()
    .prepare(
      `DELETE FROM orchestration_evals WHERE id NOT IN (
        SELECT id FROM orchestration_evals WHERE mode = @mode ORDER BY created_at DESC LIMIT 50
      ) AND mode = @mode`
    )
    .run({ mode: eval_.mode });
}

export function getRecentFailures(
  mode: string,
  limit: number = 2
): { query: string; feedback: string; created_at: string }[] {
  return getDb()
    .prepare(
      `SELECT query, feedback, created_at FROM orchestration_evals
       WHERE mode = ? AND pass_fail = 'fail' AND feedback != ''
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(mode, limit) as { query: string; feedback: string; created_at: string }[];
}

export function saveModelTelemetry(entry: {
  mode: string;
  step: string;
  model: string;
  durationMs: number;
  success: boolean;
  qualityScore?: number;
}) {
  getDb()
    .prepare(
      `INSERT INTO model_telemetry (mode, step, model, duration_ms, success, quality_score)
       VALUES (@mode, @step, @model, @durationMs, @success, @qualityScore)`
    )
    .run({
      mode: entry.mode,
      step: entry.step,
      model: entry.model,
      durationMs: Math.max(0, Math.round(entry.durationMs)),
      success: entry.success ? 1 : 0,
      qualityScore: entry.qualityScore ?? (entry.success ? 1 : 0.4),
    });

  // Keep telemetry compact: latest 500 entries per (mode, step).
  getDb()
    .prepare(
      `DELETE FROM model_telemetry
       WHERE id NOT IN (
         SELECT id FROM model_telemetry
         WHERE mode = @mode AND step = @step
         ORDER BY created_at DESC
         LIMIT 500
       )
       AND mode = @mode AND step = @step`
    )
    .run({ mode: entry.mode, step: entry.step });
}

export function getModelTelemetrySummary(
  mode: string,
  step: string,
  limit: number = 8
): Array<{
  model: string;
  avg_duration_ms: number;
  success_rate: number;
  avg_quality_score: number;
  samples: number;
}> {
  return getDb()
    .prepare(
      `SELECT
         model,
         AVG(duration_ms) AS avg_duration_ms,
         AVG(success) AS success_rate,
         AVG(quality_score) AS avg_quality_score,
         COUNT(*) AS samples
       FROM model_telemetry
       WHERE mode = ? AND step = ?
       GROUP BY model
       HAVING COUNT(*) >= 2
       ORDER BY success_rate DESC, avg_quality_score DESC, avg_duration_ms ASC
       LIMIT ?`
    )
    .all(mode, step, limit) as Array<{
    model: string;
    avg_duration_ms: number;
    success_rate: number;
    avg_quality_score: number;
    samples: number;
  }>;
}

export interface ModelRoutingPolicy {
  blockedModels: string[];
  preferredModels: string[];
  scoredModels: Array<{
    model: string;
    success_rate: number;
    avg_quality_score: number;
    avg_duration_ms: number;
    samples: number;
    composite_score: number;
  }>;
}

export function getModelRoutingPolicy(
  mode: string,
  step: string,
  opts?: {
    minSamples?: number;
    blockSuccessRateBelow?: number;
    blockQualityBelow?: number;
    preferSuccessRateAtLeast?: number;
    preferQualityAtLeast?: number;
  }
): ModelRoutingPolicy {
  const minSamples = opts?.minSamples ?? 3;
  const blockSuccessRateBelow = opts?.blockSuccessRateBelow ?? 0.35;
  const blockQualityBelow = opts?.blockQualityBelow ?? 0.45;
  const preferSuccessRateAtLeast = opts?.preferSuccessRateAtLeast ?? 0.75;
  const preferQualityAtLeast = opts?.preferQualityAtLeast ?? 0.7;

  const rows = getDb()
    .prepare(
      `SELECT
         model,
         AVG(duration_ms) AS avg_duration_ms,
         AVG(success) AS success_rate,
         AVG(quality_score) AS avg_quality_score,
         COUNT(*) AS samples
       FROM model_telemetry
       WHERE mode = ? AND step = ?
       GROUP BY model
       HAVING COUNT(*) >= ?`
    )
    .all(mode, step, minSamples) as Array<{
    model: string;
    avg_duration_ms: number;
    success_rate: number;
    avg_quality_score: number;
    samples: number;
  }>;

  if (!rows.length) {
    return { blockedModels: [], preferredModels: [], scoredModels: [] };
  }

  const minDuration = Math.min(...rows.map((r) => r.avg_duration_ms || 0));
  const maxDuration = Math.max(...rows.map((r) => r.avg_duration_ms || 1));
  const durationRange = Math.max(1, maxDuration - minDuration);

  const scored = rows.map((row) => {
    const speedScore = 1 - ((row.avg_duration_ms - minDuration) / durationRange);
    const composite_score =
      row.success_rate * 0.55 +
      row.avg_quality_score * 0.3 +
      speedScore * 0.15;

    return {
      ...row,
      composite_score,
    };
  });

  const blockedModels = scored
    .filter(
      (r) =>
        r.success_rate < blockSuccessRateBelow ||
        r.avg_quality_score < blockQualityBelow
    )
    .map((r) => r.model);

  const preferredModels = scored
    .filter(
      (r) =>
        r.success_rate >= preferSuccessRateAtLeast &&
        r.avg_quality_score >= preferQualityAtLeast
    )
    .sort((a, b) => b.composite_score - a.composite_score)
    .map((r) => r.model);

  return {
    blockedModels,
    preferredModels,
    scoredModels: scored.sort((a, b) => b.composite_score - a.composite_score),
  };
}

export function getRecentModeQualitySnapshot(
  mode: string,
  limit: number = 20
): {
  samples: number;
  passRate: number;
  avgScore: number;
} {
  const row = getDb()
    .prepare(
      `SELECT
         COUNT(*) AS samples,
         AVG(CASE WHEN pass_fail = 'pass' THEN 1.0 ELSE 0.0 END) AS pass_rate,
         AVG(score) AS avg_score
       FROM (
         SELECT pass_fail, score
         FROM orchestration_evals
         WHERE mode = ?
         ORDER BY created_at DESC
         LIMIT ?
       )`
    )
    .get(mode, limit) as {
    samples: number;
    pass_rate: number | null;
    avg_score: number | null;
  };

  return {
    samples: row?.samples ?? 0,
    passRate: row?.pass_rate ?? 1,
    avgScore: row?.avg_score ?? 1,
  };
}

// ─── Persistent web knowledge cache ───────────────────────────

export interface WebKnowledgeItem {
  title: string;
  snippet: string;
  link: string;
  source?: string;
}

function normalizeForKey(value: string): string {
  return (value || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function buildEvidenceKey(query: string, item: WebKnowledgeItem): string {
  const linkPart = normalizeForKey(item.link);
  if (linkPart) return `url:${linkPart}`;

  const titlePart = normalizeForKey(item.title).slice(0, 180);
  const snippetPart = normalizeForKey(item.snippet).slice(0, 180);
  const queryPart = normalizeForKey(query).slice(0, 80);
  return `txt:${queryPart}|${titlePart}|${snippetPart}`;
}

export function saveWebKnowledge(
  query: string,
  items: WebKnowledgeItem[],
  source: string = 'search'
): void {
  if (!query?.trim() || !Array.isArray(items) || items.length === 0) return;

  const db = getDb();
  const upsert = db.prepare(
    `INSERT INTO web_knowledge (
       evidence_key, query, title, snippet, link, source, first_seen_at, last_seen_at, hit_count
     ) VALUES (
       @evidence_key, @query, @title, @snippet, @link, @source, datetime('now'), datetime('now'), 1
     )
     ON CONFLICT(evidence_key) DO UPDATE SET
       query = excluded.query,
       title = CASE WHEN excluded.title != '' THEN excluded.title ELSE web_knowledge.title END,
       snippet = CASE WHEN excluded.snippet != '' THEN excluded.snippet ELSE web_knowledge.snippet END,
       link = CASE WHEN excluded.link != '' THEN excluded.link ELSE web_knowledge.link END,
       source = excluded.source,
       last_seen_at = datetime('now'),
       hit_count = web_knowledge.hit_count + 1`
  );

  const tx = db.transaction((rows: WebKnowledgeItem[]) => {
    for (const item of rows) {
      const safe: WebKnowledgeItem = {
        title: (item.title || '').trim(),
        snippet: (item.snippet || '').trim(),
        link: (item.link || '').trim(),
        source: item.source || source,
      };

      if (!safe.title && !safe.snippet && !safe.link) continue;

      upsert.run({
        evidence_key: buildEvidenceKey(query, safe),
        query: query.trim(),
        title: safe.title,
        snippet: safe.snippet,
        link: safe.link,
        source: safe.source || source,
      });
    }
  });

  tx(items);

  // Keep cache bounded while preserving recency.
  db.prepare(
    `DELETE FROM web_knowledge
     WHERE evidence_key NOT IN (
       SELECT evidence_key
       FROM web_knowledge
       ORDER BY last_seen_at DESC
       LIMIT 5000
     )`
  ).run();
}

export function searchWebKnowledge(query: string, limit: number = 8): WebKnowledgeItem[] {
  const normalizedQuery = (query || '').trim().toLowerCase();
  if (!normalizedQuery) return [];

  const tokens = Array.from(
    new Set(
      normalizedQuery
        .split(/[^a-z0-9]+/i)
        .map((t) => t.trim())
        .filter((t) => t.length >= 4)
    )
  ).slice(0, 8);

  const probeTokens = tokens.length > 0 ? tokens : [normalizedQuery.slice(0, 24)];
  const where = probeTokens
    .map(() => `(lower(query) LIKE ? OR lower(title) LIKE ? OR lower(snippet) LIKE ? OR lower(link) LIKE ?)`)
    .join(' OR ');

  const args: string[] = [];
  for (const token of probeTokens) {
    const like = `%${token}%`;
    args.push(like, like, like, like);
  }

  const rows = getDb()
    .prepare(
      `SELECT query, title, snippet, link, source, last_seen_at, hit_count
       FROM web_knowledge
       WHERE ${where}
       ORDER BY last_seen_at DESC
       LIMIT 200`
    )
    .all(...args) as Array<{
    query: string;
    title: string;
    snippet: string;
    link: string;
    source: string;
    last_seen_at: string;
    hit_count: number;
  }>;

  const scored = rows.map((row) => {
    const blob = `${row.query} ${row.title} ${row.snippet} ${row.link}`.toLowerCase();
    let tokenScore = 0;
    for (const token of probeTokens) {
      if (blob.includes(token)) tokenScore += 1;
    }
    return {
      row,
      score: tokenScore * 10 + Math.min(row.hit_count || 0, 10),
    };
  });

  scored.sort((a, b) => b.score - a.score);

  const deduped: WebKnowledgeItem[] = [];
  const seen = new Set<string>();
  for (const item of scored) {
    const key = `${normalizeForKey(item.row.link)}|${normalizeForKey(item.row.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push({
      title: item.row.title,
      snippet: item.row.snippet,
      link: item.row.link,
      source: item.row.source || 'cache',
    });
    if (deduped.length >= limit) break;
  }

  return deduped;
}

export default getDb;
