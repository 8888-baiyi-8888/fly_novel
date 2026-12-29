import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  keymap,
  placeholder,
  highlightActiveLine,
} from "@codemirror/view";
import {
  history,
  historyKeymap,
  standardKeymap,
  undo,
  redo,
  insertNewline,
} from "@codemirror/commands";
import {
  openSearchPanel,
  search,
  searchKeymap,
  searchPanelOpen,
  closeSearchPanel,
} from "@codemirror/search";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import {
  collapseOnSelectionFacet,
  livePreviewPlugin,
  markdownStylePlugin,
} from "codemirror-live-markdown";
import { originalText, preserveBreaks, pasteBreaks, separators } from "./text";
import "./theme.css";

const preview: Extension = [
  markdown({ addKeymap: false, completeHTMLTags: false }),
  collapseOnSelectionFacet.of(true),
  highlightActiveLine(),
  livePreviewPlugin,
  markdownStylePlugin,
  syntaxHighlighting(
    HighlightStyle.define([
      { tag: tags.quote, class: "cm-novel-quote" },
      { tag: tags.list, class: "cm-novel-list" },
      { tag: tags.contentSeparator, class: "cm-novel-divider" },
    ]),
  ),
];
const phrases = EditorState.phrases.of({
  Find: "查找",
  Replace: "替换为",
  next: "下一个",
  previous: "上一个",
  all: "全选",
  "match case": "区分大小写",
  regexp: "正则",
  "by word": "全词",
  replace: "替换",
  "replace all": "全部替换",
  close: "关闭",
});
function count(text: string) {
  let n = 0;
  for (const c of text) if (!/\s/u.test(c)) n++;
  return n;
}

/** 一章一份状态，挂载时才创建视图。卸载保留选区和 CodeMirror 历史。 */
export class Manuscript {
  private access = new Compartment();
  private mode = new Compartment();
  private state: EditorState;
  private view?: EditorView;
  private scroll = 0;
  live = true;
  failed = false;
  characters: number;
  constructor(body: string, changed: () => void, modeChanged: () => void) {
    this.characters = count(body);
    this.state = EditorState.create({
      doc: body,
      extensions: [
        preserveBreaks(body),
        history(),
        phrases,
        EditorView.lineWrapping,
        placeholder("本章暂无正文，开始写作…"),
        EditorView.contentAttributes.of({
          "aria-label": "章节正文",
          spellcheck: "false",
        }),
        EditorState.tabSize.of(4),
        search({ top: true }),
        keymap.of([
          { key: "Enter", run: insertNewline },
          ...historyKeymap,
          ...searchKeymap,
          ...standardKeymap,
        ]),
        EditorView.domEventHandlers({
          paste(event, view) {
            if (view.state.readOnly) return false;
            const text = event.clipboardData?.getData("text/plain");
            if (!text) return false;
            view.dispatch({
              ...view.state.replaceSelection(text),
              effects: pasteBreaks.of(separators(text)),
              userEvent: "input.paste",
              scrollIntoView: true,
            });
            return true;
          },
        }),
        EditorView.updateListener.of((update) => {
          this.state = update.state;
          if (!update.docChanged) return;
          update.changes.iterChanges((from, to, _a, _b, text) => {
            this.characters +=
              count(text.toString()) -
              count(update.startState.sliceDoc(from, to));
          });
          changed();
        }),
        EditorView.exceptionSink.of((error) => {
          console.error(
            "编辑器扩展异常",
            error instanceof Error ? error.name : "error",
          );
          if (this.live)
            queueMicrotask(() => {
              this.failed = true;
              this.switchMode(false);
              modeChanged();
            });
        }),
        this.mode.of(preview),
        this.access.of([]),
      ],
    });
  }
  get text() {
    return originalText(this.state);
  }
  mount(parent: HTMLElement) {
    const view = (this.view = new EditorView({ parent, state: this.state }));
    view.scrollDOM.scrollTop = this.scroll;
    return () => {
      this.state = view.state;
      this.scroll = view.scrollDOM.scrollTop;
      this.view = undefined;
      view.destroy();
    };
  }
  lock(value: boolean) {
    if (value && this.view) closeSearchPanel(this.view);
    this.view?.dispatch({
      effects: this.access.reconfigure([
        EditorState.readOnly.of(value),
        EditorView.editable.of(!value),
        ...(value ? [EditorState.changeFilter.of(() => false)] : []),
      ]),
    });
  }
  switchMode(live: boolean) {
    this.live = live;
    const spec = { effects: this.mode.reconfigure(live ? preview : []) };
    if (this.view) this.view.dispatch(spec);
    else this.state = this.state.update(spec).state;
  }
  command(action: "undo" | "redo" | "search") {
    const view = this.view;
    if (!view) return;
    view.focus();
    if (action === "search") openSearchPanel(view);
    else if (action === "undo") undo(view);
    else redo(view);
  }
  escape() {
    if (this.view?.composing) return true;
    if (this.view && searchPanelOpen(this.state))
      return closeSearchPanel(this.view);
    return false;
  }
}
