import type { CreateWorldInput, WorldList } from "@fly-novel/contracts";
import { z } from "zod";

const text = z.string().min(1);
const schema = z.object({
  worlds: z.array(
    z.object({
      id: text,
      name: text,
      description: z.string().optional(),
      managed: z.boolean().optional(),
      initializing: z.boolean().optional(),
      initializationStarted: z.boolean().optional(),
      deliveryId: text.optional(),
      createdAt: text.optional(),
    }),
  ),
  issues: z.array(z.object({ source: z.string(), reason: text })),
});

async function request(signal: AbortSignal, input?: CreateWorldInput) {
  const response = await fetch("/api/worlds", {
    signal,
    ...(input
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }
      : {}),
  });
  const json: unknown = await response.json();
  if (!response.ok) {
    const result = z.object({ error: text }).safeParse(json);
    throw new Error(
      result.success ? result.data.error : "世界服务暂时无法访问。",
    );
  }
  return json;
}

export async function listWorlds(signal: AbortSignal): Promise<WorldList> {
  const result = schema.safeParse(await request(signal));
  if (!result.success) throw new Error("世界列表格式异常，请检查服务版本。");
  return result.data;
}

export async function createWorld(
  input: CreateWorldInput,
  signal: AbortSignal,
) {
  const result = z
    .object({ id: z.uuid() })
    .safeParse(await request(signal, input));
  if (!result.success || result.data.id !== input.id)
    throw new Error("无法核实创建结果，请刷新列表。");
  return result.data.id;
}
