/**
 * Lightweight RAG (Retrieval-Augmented Generation) utilities.
 * Uses keyword-based BM25-style scoring — no embedding model required.
 */

export interface RagChunk {
    id: string;
    docId: string;
    docName: string;
    text: string;
    index: number;
}

export interface RagDocument {
    id: string;
    name: string;
    addedAt: string;
    chunkCount: number;
}

/** Split text into overlapping chunks */
export function chunkText(
    text: string,
    chunkSize = 800,
    overlap = 150
): string[] {
    const chunks: string[] = [];
    let start = 0;
    while (start < text.length) {
        const end = Math.min(start + chunkSize, text.length);
        chunks.push(text.slice(start, end).trim());
        if (end === text.length) break;
        start += chunkSize - overlap;
    }
    return chunks.filter((c) => c.length > 20);
}

/** Tokenize into lowercase words */
function tokenize(text: string): string[] {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter(Boolean);
}

/** Simple TF-IDF-inspired keyword score between query and chunk */
function scoreChunk(queryTokens: string[], chunk: string): number {
    const chunkTokens = tokenize(chunk);
    const chunkSet = new Set(chunkTokens);
    let score = 0;
    for (const qt of queryTokens) {
        if (chunkSet.has(qt)) {
            // Boost exact matches; count frequency
            const freq = chunkTokens.filter((t) => t === qt).length;
            score += 1 + Math.log(1 + freq);
        }
    }
    return score;
}

/**
 * Retrieve the top-k most relevant chunks for a query.
 * Returns empty array if no chunks score above zero.
 */
export function retrieveChunks(
    query: string,
    chunks: RagChunk[],
    topK = 4
): RagChunk[] {
    if (!chunks.length) return [];
    const queryTokens = tokenize(query);
    if (!queryTokens.length) return chunks.slice(0, topK);

    const scored = chunks.map((chunk) => ({
        chunk,
        score: scoreChunk(queryTokens, chunk.text),
    }));

    return scored
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, topK)
        .map((s) => s.chunk);
}

/** Format retrieved chunks as a context block to inject into the prompt */
export function buildRagContext(chunks: RagChunk[]): string {
    if (!chunks.length) return "";
    const sections = chunks.map(
        (c) => `[From: ${c.docName}]\n${c.text}`
    );
    return `### Relevant Knowledge Base Context\n\n${sections.join(
        "\n\n---\n\n"
    )}\n\n---\n\nUsing the context above where relevant, answer the following:`;
}
