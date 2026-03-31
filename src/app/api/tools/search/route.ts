import { NextRequest, NextResponse } from "next/server";
import { saveWebKnowledge, searchWebKnowledge } from "@/lib/db";
import { createOllama } from "ollama-ai-provider";
import { generateText } from "ai";

interface SearchResult {
  title: string;
  snippet: string;
  link: string;
  source?: string;
  extracted?: string;
}

function stripHtml(input: string): string {
  return (input || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

async function fetchSerpApi(query: string, apiKey: string, limit: number): Promise<SearchResult[]> {
  const url = new URL("https://serpapi.com/search.json");
  url.searchParams.set("q", query);
  url.searchParams.set("api_key", apiKey);
  url.searchParams.set("engine", "google");
  url.searchParams.set("num", String(limit));

  const res = await fetch(url.toString(), {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`SerpApi error: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const organicResults = data.organic_results ?? [];
  return organicResults.slice(0, limit).map((r: { title?: string; snippet?: string; link?: string }) => ({
    title: r.title ?? "",
    snippet: r.snippet ?? "",
    link: r.link ?? "",
    source: "serpapi",
  }));
}

async function fetchWikipediaActionApi(query: string, limit: number): Promise<SearchResult[]> {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  url.searchParams.set("action", "query");
  url.searchParams.set("list", "search");
  url.searchParams.set("srsearch", query);
  url.searchParams.set("srlimit", String(limit));
  url.searchParams.set("format", "json");
  url.searchParams.set("utf8", "1");

  const res = await fetch(url.toString(), {
    signal: AbortSignal.timeout(8_000),
    headers: {
      "User-Agent": "LocalMind/1.0 (research-orchestrator)",
    },
  });
  if (!res.ok) return [];

  const data = await res.json();
  const rows = data?.query?.search ?? [];
  return rows.slice(0, limit).map((r: { title?: string; snippet?: string }) => {
    const title = r.title ?? "";
    return {
      title,
      snippet: stripHtml(r.snippet ?? ""),
      link: title ? `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, "_"))}` : "",
      source: "wikipedia",
    };
  });
}

async function fetchWikimediaEnterpriseLike(query: string, limit: number): Promise<SearchResult[]> {
  const username = process.env.WIKIMEDIA_ENTERPRISE_USERNAME;
  const password = process.env.WIKIMEDIA_ENTERPRISE_PASSWORD;
  if (!username || !password) return [];

  // Best-effort authenticated Wikimedia endpoint probe.
  const token = Buffer.from(`${username}:${password}`).toString("base64");
  const url = new URL("https://api.wikimedia.org/core/v1/wikipedia/en/search/page");
  url.searchParams.set("q", query);
  url.searchParams.set("limit", String(limit));

  try {
    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: `Basic ${token}`,
        "User-Agent": "LocalMind/1.0 (research-orchestrator)",
      },
    });
    if (!res.ok) return [];

    const data = await res.json();
    const pages = data?.pages ?? [];
    return pages.slice(0, limit).map((p: { title?: string; excerpt?: string; key?: string }) => {
      const title = p.title ?? "";
      const key = p.key || title.replace(/\s+/g, "_");
      return {
        title,
        snippet: stripHtml(p.excerpt ?? ""),
        link: key ? `https://en.wikipedia.org/wiki/${encodeURIComponent(key)}` : "",
        source: "wikimedia-enterprise",
      };
    });
  } catch {
    return [];
  }
}

function dedupeResults(items: SearchResult[], limit: number): SearchResult[] {
  const out: SearchResult[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const key = `${(item.link || "").trim().toLowerCase()}|${(item.title || "").trim().toLowerCase()}`;
    if (!item.title && !item.snippet && !item.link) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }

  return out;
}

function deriveFocusedQueries(query: string): string[] {
  const normalized = query.trim();
  const q = normalized.toLowerCase();
  const focused: string[] = [normalized];

  const isStrict =
    q.includes("last 12-18 months") ||
    q.includes("last 12–18 months") ||
    q.includes("2024") ||
    q.includes("2025") ||
    q.includes("2026") ||
    q.includes("named incidents") ||
    q.includes("do not include incidents before 2024");

  if (isStrict) {
    focused.push("named cybersecurity incidents 2024 2025 2026 target attack mechanism");
    focused.push("major cyber breach 2024 2025 incident target organization ransomware");
    focused.push("significant cyber incidents 2024 2025 with victim and attack vector");
  }

  const isAiIncident =
    /(\bai\b|artificial intelligence|llm|model)/i.test(q) &&
    /(incident|attack|misuse|compromise|breach|security)/i.test(q);

  if (isAiIncident) {
    focused.push("major AI security incidents 2024 2025 named organizations");
    focused.push("AI misuse incident 2024 2025 affected organization attack mechanism");
    focused.push("LLM compromise or prompt injection incident 2024 2025 real case");
  }

  return Array.from(new Set(focused));
}

function scoreEvidence(item: SearchResult): number {
  const blob = `${item.title} ${item.snippet} ${item.link}`.toLowerCase();
  let score = 0;

  if (/(2024|2025|2026)/.test(blob)) score += 8;
  if (/incident|breach|attack|campaign|ransomware|cve-\d{4}-\d+/i.test(blob)) score += 7;
  if (/target|victim|affected|organization|company|agency|hospital|bank/i.test(blob)) score += 5;
  if (/initial access|phishing|exploit|malware|credential|oauth|supply chain|zero-day/i.test(blob)) score += 4;
  if (/wiki/i.test(item.source || "")) score += 1;
  if (/source|report|analysis/i.test(blob)) score += 1;

  return score;
}

function isCyberRelevant(item: SearchResult): boolean {
  const blob = `${item.title} ${item.snippet} ${item.link}`.toLowerCase();
  return /(cyber|ransomware|malware|phishing|breach|incident|attack|infosec|security|cve-|vulnerability|credential|extortion)/i.test(blob);
}

function isAiIncidentQuery(query: string): boolean {
  const q = query.toLowerCase();
  return /(\bai\b|artificial intelligence|llm|model)/i.test(q) && /(incident|attack|misuse|compromise|breach|security)/i.test(q);
}

function isAiIncidentRelevant(item: SearchResult): boolean {
  const blob = `${item.title} ${item.snippet} ${item.link}`.toLowerCase();
  const hasAi = /(\bai\b|artificial intelligence|llm|model|generative ai|prompt injection|model poisoning|deepfake)/i.test(blob);
  const hasIncident = /(incident|attack|misuse|compromise|breach|security|vulnerability|exploit)/i.test(blob);
  return hasAi && hasIncident;
}

async function fetchPageText(url: string): Promise<string> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(9_000),
      headers: {
        "User-Agent": "LocalMind/1.0 (research-orchestrator)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    if (!res.ok) return "";

    const html = await res.text();
    // Lightweight extraction: remove scripts/styles/tags and compact whitespace.
    const cleaned = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;|&#160;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/\s+/g, " ")
      .trim();

    return cleaned.slice(0, 20_000);
  } catch {
    return "";
  }
}

async function extractImportantWithLlm(params: {
  query: string;
  title: string;
  link: string;
  snippet: string;
  pageText: string;
}): Promise<string> {
  const ollamaUrl = process.env.OLLAMA_URL;
  if (!ollamaUrl) return "";

  const modelName = process.env.SEARCH_ENRICH_MODEL || "qwen2.5:1.5b";
  const ollama = createOllama({ baseURL: `${ollamaUrl}/api` });

  const sourceText = (params.pageText || params.snippet || "").slice(0, 12_000);
  if (!sourceText) return "";

  try {
    const { text } = await generateText({
      model: ollama(modelName),
      system:
        "Extract only high-value factual security information from source text. Prefer incident name, year, target/victim, and attack mechanism. Do not invent. If insufficient, return 'INSUFFICIENT'. Keep concise.",
      messages: [
        {
          role: "user",
          content: `User query:\n${params.query}\n\nSource title: ${params.title}\nSource URL: ${params.link}\n\nSource content:\n${sourceText}`,
        },
      ],
      temperature: 0,
      maxTokens: 260,
      abortSignal: AbortSignal.timeout(10_000),
    });

    const summary = text.replace(/\s+/g, " ").trim();
    if (!summary || /^insufficient\.?$/i.test(summary)) return "";
    return summary;
  } catch {
    return "";
  }
}

async function enrichTopResultsWithExtraction(query: string, results: SearchResult[]): Promise<SearchResult[]> {
  const top = results.slice(0, 5);
  const rest = results.slice(5);

  const enrichedTop = await Promise.all(
    top.map(async (item) => {
      const pageText = await fetchPageText(item.link);
      const extracted = await extractImportantWithLlm({
        query,
        title: item.title,
        link: item.link,
        snippet: item.snippet,
        pageText,
      });

      return {
        ...item,
        extracted,
        snippet: extracted || item.snippet,
      };
    })
  );

  return [...enrichedTop, ...rest];
}

export async function POST(req: NextRequest) {
  try {
    const { query } = await req.json();

    if (!query || typeof query !== "string") {
      return NextResponse.json(
        { error: "query (string) is required" },
        { status: 400 }
      );
    }

    const normalizedQuery = query.trim();
    const focusedQueries = deriveFocusedQueries(normalizedQuery);
    const cachedResults = searchWebKnowledge(normalizedQuery, 16);
    const apiKey = process.env.SERPAPI_KEY;

    const liveBatches = await Promise.all(
      focusedQueries.map(async (fq) => {
        const [googleRes, wikiRes, wikiEnterpriseRes] = await Promise.all([
          apiKey ? fetchSerpApi(fq, apiKey, 8).catch(() => []) : Promise.resolve([]),
          fetchWikipediaActionApi(fq, 6).catch(() => []),
          fetchWikimediaEnterpriseLike(fq, 6).catch(() => []),
        ]);

        return {
          query: fq,
          serpapi: googleRes,
          wikipedia: wikiRes,
          wikimediaEnterprise: wikiEnterpriseRes,
          merged: [...googleRes, ...wikiEnterpriseRes, ...wikiRes],
        };
      })
    );

    const allLive = dedupeResults(
      liveBatches.flatMap((b) => b.merged),
      36
    );

    const cyberLive = allLive.filter(isCyberRelevant);
    const aiQuery = isAiIncidentQuery(normalizedQuery);
    const aiLive = allLive.filter(isAiIncidentRelevant);

    let liveResults = [...(aiQuery ? (aiLive.length > 0 ? aiLive : cyberLive) : (cyberLive.length > 0 ? cyberLive : allLive))]
      .sort((a, b) => scoreEvidence(b) - scoreEvidence(a))
      .slice(0, 16);

    liveResults = await enrichTopResultsWithExtraction(normalizedQuery, liveResults);

    if (liveResults.length > 0) {
      saveWebKnowledge(normalizedQuery, liveResults, "multi-source");
    }

    const combined = dedupeResults(
      [...liveResults, ...cachedResults.map((r) => ({ ...r, source: r.source || "cache" }))],
      16
    );

    if (combined.length === 0) {
      return NextResponse.json(
        { error: "No evidence found from search sources", query: normalizedQuery, results: [] },
        { status: 404 }
      );
    }

    return NextResponse.json({
      query: normalizedQuery,
      results: combined,
      meta: {
        cacheHits: cachedResults.length,
        liveFetched: liveResults.length,
        enrichedTop: Math.min(5, liveResults.length),
        sources: {
          serpapi: liveBatches.reduce((n, b) => n + b.serpapi.length, 0),
          wikipedia: liveBatches.reduce((n, b) => n + b.wikipedia.length, 0),
          wikimediaEnterprise: liveBatches.reduce((n, b) => n + b.wikimediaEnterprise.length, 0),
        },
        focusedQueries,
        mode: liveResults.length > 0 ? "live+cache" : "cache-only",
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Search failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
