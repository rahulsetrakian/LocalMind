"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "./ui/button";
import { Avatar, AvatarFallback } from "./ui/avatar";
import { GearIcon, TrashIcon } from "@radix-ui/react-icons";
import { useState } from "react";
import EditUsernameForm from "./edit-username-form";
import PullModel from "./pull-model";
import useChatStore from "@/app/hooks/useChatStore";
import { Textarea } from "./ui/textarea";
import { Label } from "./ui/label";
import { toast } from "sonner";
import RagDocuments from "./rag-documents";

export default function UserSettings() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);

  const userName = useChatStore((state) => state.userName);
  const systemPrompt = useChatStore((state) => state.systemPrompt);
  const setSystemPrompt = useChatStore((state) => state.setSystemPrompt);
  const clearAllChats = useChatStore((state) => state.clearAllChats);

  const [draftPrompt, setDraftPrompt] = useState(systemPrompt);

  const handleSaveSettings = () => {
    setSystemPrompt(draftPrompt);
    setSettingsOpen(false);
    toast.success("Settings saved");
  };

  const handleClearAll = () => {
    clearAllChats();
    setClearOpen(false);
    toast.success("All chats cleared");
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="flex justify-start gap-3 w-full h-14 text-base font-normal items-center"
        >
          <Avatar className="flex justify-start items-center overflow-hidden">
            <AvatarFallback>{userName.substring(0, 2).toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="text-xs truncate">
            <p>{userName}</p>
          </div>
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent className="w-52 p-2">
        {/* Pull model */}
        <DropdownMenuItem onSelect={(e) => e.preventDefault()}>
          <PullModel />
        </DropdownMenuItem>

        {/* Settings */}
        <Dialog open={settingsOpen} onOpenChange={(o) => { setSettingsOpen(o); if (o) setDraftPrompt(systemPrompt); }}>
          <DialogTrigger className="w-full">
            <DropdownMenuItem onSelect={(e) => e.preventDefault()}>
              <div className="flex w-full gap-2 p-1 items-center cursor-pointer">
                <GearIcon className="w-4 h-4" />
                Settings
              </div>
            </DropdownMenuItem>
          </DialogTrigger>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Settings</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <EditUsernameForm setOpen={setSettingsOpen} />
              <div className="space-y-2">
                <Label htmlFor="system-prompt">System Prompt</Label>
                <Textarea
                  id="system-prompt"
                  placeholder="e.g. You are a helpful coding assistant who replies concisely."
                  value={draftPrompt}
                  onChange={(e) => setDraftPrompt(e.target.value)}
                  className="min-h-[100px] resize-none text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  Applied to every new message as the AI&apos;s persona/instructions.
                </p>
              </div>
              <Button className="w-full" onClick={handleSaveSettings}>
                Save settings
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Knowledge Base (RAG) */}
        <DropdownMenuItem onSelect={(e) => e.preventDefault()}>
          <RagDocuments />
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        {/* Clear all chats */}
        <Dialog open={clearOpen} onOpenChange={setClearOpen}>
          <DialogTrigger className="w-full">
            <DropdownMenuItem onSelect={(e) => e.preventDefault()}>
              <div className="flex w-full gap-2 p-1 items-center cursor-pointer text-red-500 hover:text-red-500">
                <TrashIcon className="w-4 h-4" />
                Clear all chats
              </div>
            </DropdownMenuItem>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Clear all chats?</DialogTitle>
              <DialogDescription>
                This will permanently delete all your conversation history. This action cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setClearOpen(false)}>Cancel</Button>
              <Button variant="destructive" onClick={handleClearAll}>Clear all</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
