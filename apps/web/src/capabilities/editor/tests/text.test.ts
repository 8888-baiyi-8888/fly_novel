import { EditorState } from "@codemirror/state";
import { history, undo, redo } from "@codemirror/commands";
import { test, expect } from "vitest";
import { preserveBreaks, originalText, pasteBreaks, separators } from "../text";
test.each(["\r", "\n", "\r\n", "\r\n\n\r"])(
  "局部编辑、粘贴与撤销保留原文 %j",
  (eol) => {
    const raw = "\ufeff　\t潮🌙  " + eol + "---\r\n\r\n  \n尾  ";
    let state = EditorState.create({
      doc: raw,
      extensions: [history(), preserveBreaks(raw)],
    });
    expect(originalText(state)).toBe(raw);
    state = state.update({ changes: { from: 3, to: 4, insert: "海" } }).state;
    expect(originalText(state)).toBe(raw.replace("潮", "海"));
    const insert = "\r新\n行\r\n";
    state = state.update({
      changes: { from: 1, insert },
      effects: pasteBreaks.of(separators(insert)),
    }).state;
    const pasted = raw.replace("潮", "海").replace("　", insert + "　");
    expect(originalText(state)).toBe(pasted);
    const target = {
      get state() {
        return state;
      },
      dispatch(tr: import("@codemirror/state").Transaction) {
        state = tr.state;
      },
    };
    while (undo(target)) {}
    expect(originalText(state)).toBe(raw);
    while (redo(target)) {}
    expect(originalText(state)).toBe(pasted);
  },
);
test("连续输入与多段替换撤销后仍逐行对应", () => {
  const raw = "a\r\nb\nc\rd";
  let state = EditorState.create({
    doc: raw,
    extensions: [history(), preserveBreaks(raw)],
  });
  const target = {
    get state() {
      return state;
    },
    dispatch(tr: import("@codemirror/state").Transaction) {
      state = tr.state;
    },
  };
  for (const from of [1, 2, 3])
    state = state.update({
      changes: { from, insert: "\n" },
      userEvent: "input.type",
    }).state;
  expect(originalText(state)).toBe("a" + "\r\n".repeat(4) + "b\nc\rd");
  expect(undo(target)).toBe(true);
  expect(originalText(state)).toBe(raw);
  expect(redo(target)).toBe(true);
  expect(originalText(state)).toBe("a" + "\r\n".repeat(4) + "b\nc\rd");
  undo(target);
  state = state.update({
    changes: [
      { from: 1, to: 2, insert: "-" },
      { from: 5, to: 6, insert: "\n\n" },
    ],
  }).state;
  expect(originalText(state)).toBe("a-b\nc\r\rd");
  undo(target);
  expect(originalText(state)).toBe(raw);
});
