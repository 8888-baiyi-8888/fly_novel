import { createStore } from "zustand/vanilla";
import type { ChapterDraftView } from "@fly-novel/contracts";
import { Manuscript } from "@/capabilities/editor";

import { addressKey, mark, put, type Address, type Copy } from "./localDrafts";
export class LocalDraft {
  readonly editor: Manuscript;
  readonly ui;
  private readonly copyId: string;
  private timer?: number;
  private deadline?: number;
  private running?: Promise<boolean>;
  private readonly address: Address;
  readonly baseRevision: number;
  constructor(
    scope: string,
    server: ChapterDraftView,
    readonly windowId: string,
    local?: Copy,
    unavailable = false,
  ) {
    const { worldId, novelId, id, revision } = server;
    this.address = { scope, worldId, novelId, id };
    this.baseRevision = revision;
    this.copyId =
      local?.windowId === windowId ? local.copyId : crypto.randomUUID();
    this.ui = createStore(() => ({
      title: local?.title ?? server.title,
      sequence: local?.sequence ?? 0,
      saved: local?.sequence ?? 0,
      restored: !!local,
      saving: false,
      error: unavailable ? "无法读取本地副本，请先备份原文。" : "",
      live: true,
    }));
    this.editor = new Manuscript(
      local?.body ?? server.body,
      () => this.edit(),
      () => this.ui.setState({ live: false }),
    );
  }
  get dirty() {
    const { sequence, saved } = this.ui.getState();
    return sequence !== saved;
  }
  edit(title = this.ui.getState().title) {
    mark([addressKey(this.address)]);
    this.ui.setState((s) => ({
      title,
      sequence: s.sequence + 1,
      restored: false,
    }));
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.flush(), 450);
    this.deadline ??= window.setTimeout(() => void this.flush(), 2000);
  }
  private clear() {
    window.clearTimeout(this.timer);
    window.clearTimeout(this.deadline);
    this.deadline = this.timer = undefined;
  }
  flush(): Promise<boolean> {
    this.clear();
    if (!this.dirty) return Promise.resolve(true);
    if (!this.running)
      this.running = this.persist().finally(() => {
        this.running = undefined;
      });
    return this.running;
  }
  private async persist() {
    this.ui.setState({ saving: true });
    try {
      while (this.dirty) {
        this.clear();
        const { sequence, title, saved } = this.ui.getState();
        await put(
          {
            ...this.address,
            formatVersion: 1,
            windowId: this.windowId,
            copyId: this.copyId,
            baseRevision: this.baseRevision,
            sequence,
            title,
            body: this.editor.text,
            savedAt: Date.now(),
            unsynced: true,
          },
          saved,
        );
        this.ui.setState({ saved: sequence, error: "" });
      }
      return true;
    } catch (error) {
      this.ui.setState({
        error:
          error instanceof DOMException && error.name === "QuotaExceededError"
            ? "浏览器存储空间不足。"
            : "本地存储不可用或副本已变化。",
      });
      return false;
    } finally {
      this.ui.setState({ saving: false });
    }
  }
}
