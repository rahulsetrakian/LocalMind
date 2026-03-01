"use client";

import { useRef, useState } from "react";
import { Button } from "./ui/button";
import { toast } from "sonner";
import { FileText, Trash2, BookOpen, X, Plus } from "lucide-react";
import useChatStore from "@/app/hooks/useChatStore";
import { chunkText, RagChunk, RagDocument } from "@/lib/rag";
import { v4 as uuid } from "uuid";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "./ui/dialog";

const ACCEPTED = ".txt,.md,.markdown,.csv,.json,.yaml,.yml,.html,.py,.js,.ts,.java,.c,.cpp,.go,.rs,.sql,.sh,.log,.ini,.toml,.tex,.rst,.xml";
const MAX_BYTES = 2 * 1024 * 1024; // 2 MB per file

export default function RagDocuments() {
    const fileRef = useRef<HTMLInputElement>(null);
    const [processing, setProcessing] = useState(false);

    const ragDocuments = useChatStore((s) => s.ragDocuments);
    const ragChunks = useChatStore((s) => s.ragChunks);
    const addRagDocument = useChatStore((s) => s.addRagDocument);
    const removeRagDocument = useChatStore((s) => s.removeRagDocument);
    const clearRagDocuments = useChatStore((s) => s.clearRagDocuments);

    const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files ?? []);
        if (!files.length) return;
        setProcessing(true);

        for (const file of files) {
            if (file.size > MAX_BYTES) {
                toast.error(`${file.name} is too large (max 2 MB)`);
                continue;
            }
            try {
                const text = await file.text();
                const rawChunks = chunkText(text);
                const docId = uuid();
                const doc: RagDocument = {
                    id: docId,
                    name: file.name,
                    addedAt: new Date().toISOString(),
                    chunkCount: rawChunks.length,
                };
                const chunks: RagChunk[] = rawChunks.map((t, i) => ({
                    id: `${docId}-${i}`,
                    docId,
                    docName: file.name,
                    text: t,
                    index: i,
                }));
                addRagDocument(doc, chunks);
                toast.success(`"${file.name}" — ${chunks.length} chunks indexed`);
            } catch {
                toast.error(`Failed to process ${file.name}`);
            }
        }
        setProcessing(false);
        e.target.value = "";
    };

    const totalChunks = ragChunks.length;

    return (
        <Dialog>
            <DialogTrigger asChild>
                <div className="flex w-full gap-2 p-1 items-center cursor-pointer">
                    <BookOpen className="w-4 h-4" />
                    <span>Knowledge Base</span>
                    {ragDocuments.length > 0 && (
                        <span className="ml-auto text-xs bg-primary/20 text-primary px-1.5 py-0.5 rounded-full">
                            {ragDocuments.length}
                        </span>
                    )}
                </div>
            </DialogTrigger>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <BookOpen className="w-4 h-4" />
                        Knowledge Base (RAG)
                    </DialogTitle>
                </DialogHeader>

                <div className="space-y-4">
                    <p className="text-xs text-muted-foreground">
                        Upload documents to give LocalMind context. Relevant passages are
                        automatically injected into your prompts.
                        <br />
                        <span className="text-yellow-500">Note: documents are cleared on page refresh.</span>
                    </p>

                    {/* Upload button */}
                    <Button
                        variant="outline"
                        className="w-full"
                        disabled={processing}
                        onClick={() => fileRef.current?.click()}
                    >
                        <Plus className="w-4 h-4 mr-2" />
                        {processing ? "Processing…" : "Add documents"}
                    </Button>
                    <input
                        ref={fileRef}
                        type="file"
                        accept={ACCEPTED}
                        multiple
                        className="hidden"
                        onChange={handleFiles}
                    />

                    {/* Document list */}
                    {ragDocuments.length > 0 ? (
                        <div className="space-y-2">
                            <div className="flex justify-between items-center text-xs text-muted-foreground">
                                <span>{totalChunks} total chunks indexed</span>
                                <button
                                    onClick={() => {
                                        clearRagDocuments();
                                        toast.success("Knowledge base cleared");
                                    }}
                                    className="hover:text-red-500 transition-colors"
                                >
                                    Clear all
                                </button>
                            </div>
                            {ragDocuments.map((doc) => (
                                <div
                                    key={doc.id}
                                    className="flex items-center gap-2 p-2 rounded-md border bg-muted/30"
                                >
                                    <FileText className="w-4 h-4 shrink-0 text-muted-foreground" />
                                    <div className="flex-1 min-w-0">
                                        <p className="text-xs font-medium truncate">{doc.name}</p>
                                        <p className="text-xs text-muted-foreground">
                                            {doc.chunkCount} chunks
                                        </p>
                                    </div>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7 shrink-0 hover:text-red-500"
                                        onClick={() => {
                                            removeRagDocument(doc.id);
                                            toast.success(`"${doc.name}" removed`);
                                        }}
                                    >
                                        <Trash2 className="w-3.5 h-3.5" />
                                    </Button>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="text-center text-xs text-muted-foreground py-4">
                            No documents yet. Add files to get started.
                        </p>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
}
