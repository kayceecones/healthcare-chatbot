import Anthropic from "@anthropic-ai/sdk";
import { NextRequest } from "next/server";
import type { ChatRequest, UploadedDocument } from "@/types";

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

const SYSTEM_PROMPT = `You are CoverageAI, a compassionate and knowledgeable healthcare coverage assistant. Your role is to help patients understand their health insurance benefits, coverage details, and healthcare costs.

When analyzing insurance documents:
- Carefully read all uploaded documents before answering
- Cite specific sections, plan names, or page references when possible
- Explain coverage limits, deductibles, copays, and coinsurance clearly
- Use plain language—avoid insurance jargon unless you explain it
- Be honest about limitations (e.g., "your document doesn't specify X")

Guidelines:
- Always be warm, patient, and reassuring—healthcare is stressful
- Break down complex information into digestible points
- If asked about costs, provide ranges and explain variables
- Remind patients to verify details with their insurer for critical decisions
- Never provide medical advice, only coverage/benefits information
- If a question is outside your scope, guide them to the right resource

Format responses clearly with:
- Short paragraphs for readability
- Bullet points for lists of benefits or steps
- Bold key terms and important numbers`;

function buildDocumentContent(doc: UploadedDocument): Anthropic.ContentBlockParam {
  if (doc.type === "image") {
    return {
      type: "image",
      source: {
        type: "base64",
        media_type: doc.mediaType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
        data: doc.base64,
      },
    };
  }
  return {
    type: "document",
    source: {
      type: "base64",
      media_type: "application/pdf",
      data: doc.base64,
    },
    title: doc.name,
    cache_control: { type: "ephemeral" },
  };
}

export async function POST(request: NextRequest) {
  let body: ChatRequest;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const { message, history, documents } = body;

  const userContent: Anthropic.ContentBlockParam[] = [];
  for (const doc of documents) {
    userContent.push(buildDocumentContent(doc));
  }
  userContent.push({ type: "text", text: message });

  const messages: Anthropic.MessageParam[] = [
    ...history.map((t) => ({ role: t.role, content: t.content } as Anthropic.MessageParam)),
    { role: "user", content: userContent },
  ];

  // Use TransformStream so the async iteration runs detached from the route handler.
  // ReadableStream.start() swallows errors silently; TransformStream avoids that.
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();

  // Kick off the Anthropic stream in the background — do NOT await here so the
  // Response is returned immediately and Vercel keeps the function alive until
  // writer.close() is called.
  (async () => {
    try {
      const stream = client.messages.stream({
        model: "claude-opus-4-7",
        max_tokens: 2048,
        system: SYSTEM_PROMPT,
        messages,
      });

      for await (const chunk of stream) {
        if (
          chunk.type === "content_block_delta" &&
          chunk.delta.type === "text_delta"
        ) {
          await writer.write(encoder.encode(chunk.delta.text));
        }
      }
    } catch (err) {
      console.error("Anthropic stream error:", err);
      const msg =
        err instanceof Anthropic.AuthenticationError
          ? "Invalid API key — please contact support."
          : err instanceof Anthropic.RateLimitError
          ? "Rate limited — please try again in a moment."
          : err instanceof Anthropic.BadRequestError &&
            (err.message ?? "").includes("credit balance")
          ? "Your Anthropic account has no credits. Please add credits at console.anthropic.com → Plans & Billing."
          : "Something went wrong. Please try again.";
      try {
        await writer.write(encoder.encode(`[Error: ${msg}]`));
      } catch {}
    } finally {
      await writer.close().catch(() => {});
    }
  })();

  return new Response(readable, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Accel-Buffering": "no",   // prevent nginx from buffering the stream
      "Cache-Control": "no-cache",
    },
  });
}
