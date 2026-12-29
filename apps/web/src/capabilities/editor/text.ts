import { EditorState, StateField, StateEffect } from "@codemirror/state";
import { invertedEffects } from "@codemirror/commands";

const restore = StateEffect.define<readonly string[]>();
export const pasteBreaks = StateEffect.define<readonly string[]>();
export const separators = (text: string) => text.match(/\r\n|\r|\n/g) ?? [];
// CodeMirror 每个换行占一个位置。按换行之前的行号维护原始分隔符，只有增删行才复制表。
const endings = StateField.define<readonly string[]>({
  create: () => [],
  update(old, tr) {
    if (!tr.docChanged) return old;
    const restored = tr.effects.filter((e) => e.is(restore)).at(-1);
    if (restored) return restored.value;
    const paste = tr.effects.find((e) => e.is(pasteBreaks))?.value;
    let next: string[] | undefined,
      delta = 0;
    tr.changes.iterChanges((from, to, _a, _b, insert) => {
      const doc = tr.startState.doc;
      const first = doc.lineAt(from).number - 1;
      const removed = doc.lineAt(to).number - 1 - first;
      const added = insert.lines - 1;
      if (!removed && !added) return;
      const index = first + delta;
      const lines =
        paste?.length === added
          ? paste
          : Array<string>(added).fill(old[first] ?? old[first - 1] ?? "\n");
      const before = next ?? old;
      next = before
        .slice(0, index)
        .concat(lines, before.slice(index + removed));
      delta += added - removed;
    });
    return next ?? old;
  },
});
export function preserveBreaks(body: string) {
  const initial = separators(body);
  return [
    endings.init(() => initial),
    invertedEffects.of((tr) => {
      if (!tr.docChanged) return [];
      const old = tr.startState.field(endings);
      let changed = false;
      tr.changes.iterChanges((from, to, _a, _b, insert) => {
        if (
          insert.lines > 1 ||
          tr.startState.doc.lineAt(from).number !==
            tr.startState.doc.lineAt(to).number
        )
          changed = true;
      });
      return changed ? [restore.of(old)] : [];
    }),
  ];
}
export function originalText(state: EditorState) {
  const lines = state.field(endings);
  let n = 0;
  return state.doc.toString().replace(/\n/g, () => lines[n++]);
}
