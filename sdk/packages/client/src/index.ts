import type {
  CommandBatch,
  ComponentManifest,
  DataSourceDescriptor,
  ExecutionResult,
  PageDocument,
} from "@visual-customizer/core";
export interface PlanResult {
  mode: "demo" | "model";
  status: "ready" | "clarification" | "unsupported";
  message: string;
  command?: CommandBatch;
  clientAction?: "undo" | "redo";
  choices?: string[];
}
export interface GatewayOptions {
  baseUrl?: string;
  token?: string;
  components: ComponentManifest[];
  dataSources?: DataSourceDescriptor[];
}
export class GatewayError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
    this.name = "GatewayError";
  }
}
export class GatewayClient {
  constructor(public options: GatewayOptions) {}
  private async request(path: string, init: RequestInit = {}) {
    const response = await fetch(`${this.options.baseUrl ?? ""}${path}`, {
      ...init,
      headers: {
        ...(init.body instanceof Blob
          ? {}
          : { "Content-Type": "application/json" }),
        ...(this.options.token
          ? { Authorization: `Bearer ${this.options.token}` }
          : {}),
        ...init.headers,
      },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new GatewayError(
        body.message ||
          body.error?.message ||
          body.error ||
          `请求失败（${response.status}）`,
        response.status,
        body.code,
      );
    return body;
  }
  health(): Promise<Record<string, unknown>> {
    return this.request("/api/health");
  }
  plan(
    input: {
      text: string;
      mode: "demo" | "model";
      page: PageDocument;
      selectedId?: string;
    },
    signal?: AbortSignal,
  ): Promise<PlanResult> {
    return this.request("/api/plan", {
      method: "POST",
      signal,
      body: JSON.stringify({
        ...input,
        components: this.options.components,
        dataSources: this.options.dataSources ?? [],
      }),
    });
  }
  load(id: string): Promise<{ page: PageDocument | null }> {
    return this.request(`/api/pages/${encodeURIComponent(id)}`);
  }
  save(
    page: PageDocument,
    expectedRevision: number | null,
  ): Promise<{ page: PageDocument }> {
    return this.request(`/api/pages/${encodeURIComponent(page.id)}`, {
      method: "PUT",
      body: JSON.stringify({ page, expectedRevision }),
    });
  }
  transcribe(audio: Blob, signal?: AbortSignal): Promise<{ text: string }> {
    return this.request("/api/transcribe", {
      method: "POST",
      signal,
      body: audio,
      headers: { "Content-Type": audio.type || "audio/webm" },
    });
  }
  connectCommands(options: {
    pageId: string;
    onCommand: CommandReceiver;
    onStatus: (status: string) => void;
    onError?: (message: string) => void;
  }): () => void {
    let disposed = false;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const clientId = `browser-${crypto.randomUUID()}`;
    const connect = () => {
      if (disposed) return;
      const url = new URL(
        "/api/events",
        this.options.baseUrl || window.location.href,
      );
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const protocols = ["visual-customizer-v1"];
      if (this.options.token) {
        const bytes = new TextEncoder().encode(this.options.token);
        protocols.push(
          `gateway-auth.${btoa(String.fromCharCode(...bytes))
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, "")}`,
        );
      }
      socket = new WebSocket(url, protocols);
      options.onStatus("连接外部指令…");
      socket.onopen = () =>
        socket?.send(
          JSON.stringify({
            type: "subscribe",
            pageId: options.pageId,
            clientId,
          }),
        );
      socket.onmessage = (event) => {
        if (disposed) return;
        try {
          const message = JSON.parse(String(event.data));
          if (message.type === "subscribed") {
            attempts = 0;
            options.onStatus("外部指令已连接");
          }
          if (message.type === "error") {
            options.onError?.(message.error?.message || "外部指令连接异常");
            if (message.error?.code === "ACTIVE_EXECUTOR_EXISTS") {
              options.onStatus("其他标签页正在接收指令");
              socket?.close();
            }
          }
          if (
            message.type === "command" &&
            message.command?.pageId === options.pageId
          ) {
            const result = options.onCommand(message.command);
            socket?.send(
              JSON.stringify({
                type: "result",
                eventId: message.eventId,
                result: {
                  ok: result.ok,
                  code: result.code,
                  message: result.message,
                  revision: result.revision,
                },
              }),
            );
          }
        } catch {
          options.onError?.("收到无法处理的外部消息。");
        }
      };
      socket.onclose = () => {
        if (disposed) return;
        options.onStatus("外部指令断开，正在重连");
        retry = setTimeout(connect, Math.min(1000 * 2 ** attempts++, 10000));
      };
      socket.onerror = () => options.onStatus("外部指令连接未就绪");
    };
    connect();
    return () => {
      disposed = true;
      if (retry) clearTimeout(retry);
      if (socket?.readyState === WebSocket.CONNECTING) {
        socket.onopen = () => socket?.close();
      } else socket?.close();
    };
  }
}

interface RecognitionEvent {
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  resultIndex: number;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};
export function browserSpeechAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(
      (window as SpeechWindow).SpeechRecognition ||
      (window as SpeechWindow).webkitSpeechRecognition,
    )
  );
}
export function startBrowserSpeech(callbacks: {
  onPartial: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}): { stop: () => void; abort: () => void } {
  const Speech =
    (window as SpeechWindow).SpeechRecognition ||
    (window as SpeechWindow).webkitSpeechRecognition;
  if (!Speech)
    throw new Error(
      "当前浏览器没有语音识别能力，可配置网关转写或使用文字输入。",
    );
  const recognition = new Speech();
  let finalText = "";
  let cancelled = false;
  recognition.lang = "zh-CN";
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.onresult = (event) => {
    let partial = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (result.isFinal) finalText += result[0].transcript;
      else partial += result[0].transcript;
    }
    callbacks.onPartial(finalText + partial);
  };
  recognition.onerror = (event) => {
    cancelled = true;
    callbacks.onError(
      event.error === "not-allowed"
        ? "麦克风权限未获允许，请在浏览器中开启或使用文字输入。"
        : `语音识别未完成：${event.error}`,
    );
  };
  recognition.onend = () => {
    callbacks.onEnd();
    if (!cancelled && finalText.trim()) callbacks.onFinal(finalText.trim());
  };
  recognition.start();
  return {
    stop: () => recognition.stop(),
    abort: () => {
      cancelled = true;
      recognition.abort();
    },
  };
}

export function makeCommand(
  page: PageDocument,
  operations: CommandBatch["operations"],
): CommandBatch {
  return {
    id: crypto.randomUUID(),
    pageId: page.id,
    baseRevision: page.revision,
    operations,
  };
}
export type CommandReceiver = (command: CommandBatch) => ExecutionResult;
export interface CapabilityRequest {
  schemaVersion: 1;
  kind: "component-capability-request";
  id: string;
  requirement: string;
  framework: "react" | "vue";
  context: unknown;
  acceptanceCriteria: string[];
}
export function createCapabilityRequest(
  requirement: string,
  framework: "react" | "vue",
  context: unknown,
): CapabilityRequest {
  if (!requirement.trim() || requirement.length > 4000)
    throw new Error("请提供1至4000字的组件开发需求。");
  return {
    schemaVersion: 1,
    kind: "component-capability-request",
    id: `capability-${crypto.randomUUID()}`,
    requirement: requirement.trim(),
    framework,
    context,
    acceptanceCriteria: [
      "提供稳定组件标识、版本、属性Schema和默认配置",
      "组件源码通过类型、行为和目标页面验证后显式注册",
      "移动、隐藏和恢复时遵循状态契约",
      "不执行模型返回的任意运行时代码",
    ],
  };
}
