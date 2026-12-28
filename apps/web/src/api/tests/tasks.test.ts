import { expect, test } from "vitest";
import { parseTasks } from "../tasks";
test("仅保留同根且业务类型匹配的工作台任务，异常链接逐项提示", () => {
  const valid = "/workbench?world=w&scope=s&page=batch&id=n&item=b";
  const tasks = [
    valid,
    "https://example.org" + valid,
    valid + "&id=n",
    valid.replace("scope=s", "scope=x"),
    "/workbench?world=w&scope=s&page=story&id=x",
    valid + "#tasks",
  ].map((href) => ({
    kind: "novel",
    title: "创作",
    worldName: "北境",
    href,
    status: "waiting",
  }));
  const data = parseTasks({ tasks, issues: ["来源异常"] }, "s");
  expect(data.tasks).toEqual([tasks[0]]);
  expect(data.issues).toHaveLength(tasks.length);
  expect(() =>
    parseTasks(
      { tasks: [{ ...tasks[0], status: "cancelled" }], issues: [] },
      "s",
    ),
  ).toThrow();
});
