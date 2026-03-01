import { createOllama } from 'ollama-ai-provider';
import { streamText, convertToCoreMessages, CoreMessage, UserContent } from 'ai';

export const runtime = "edge";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const { messages, selectedModel, data, systemPrompt } = await req.json();

  const ollamaUrl = process.env.OLLAMA_URL;
  const ollama = createOllama({ baseURL: ollamaUrl + "/api" });

  const initialMessages = messages.slice(0, -1);
  const currentMessage = messages[messages.length - 1];

  // Build message content array
  const messageContent: UserContent = [{ type: 'text', text: currentMessage.content }];

  // Add images if they exist
  data?.images?.forEach((imageUrl: string) => {
    const image = new URL(imageUrl);
    messageContent.push({ type: 'image', image });
  });

  const result = await streamText({
    model: ollama(selectedModel),
    system: systemPrompt || undefined,
    messages: [
      ...convertToCoreMessages(initialMessages),
      { role: 'user', content: messageContent },
    ],
  });

  return result.toDataStreamResponse();
}
