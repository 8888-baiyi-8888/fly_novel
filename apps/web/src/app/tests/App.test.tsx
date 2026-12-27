// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "@/app/App";

afterEach(cleanup);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
test("仅名称世界可检索、查看状态并进入", async () => {
  history.replaceState(null, "", "/");
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        worlds: [{ id: "first", name: "星海", managed: true }],
        issues: [],
      }),
    ),
  );
  render(<App />);
  expect(screen.getByRole("heading").textContent).toContain("世界星图");
  const item = await screen.findByRole("button", { name: /星海/ });
  item.click();
  expect(
    (await screen.findByRole("link", { name: /进入世界/ })).getAttribute(
      "href",
    ),
  ).toBe("/workbench?world=first");
});
test("保留工作台深链", () => {
  history.replaceState(null, "", "/workbench");
  render(<App />);
  expect(screen.getByRole("link").getAttribute("href")).toBe("/");
});

test("不可读取的记录不会被展示成首次创建的空状态", async () => {
  history.replaceState(null, "", "/");
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        worlds: [],
        issues: [{ source: "unknown", reason: "版本未知" }],
      }),
    ),
  );
  render(<App />);
  expect((await screen.findByRole("alert")).textContent).toContain("版本未知");
  expect(screen.queryByText("创建你的第一个世界")).toBeNull();
});
