// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "@/app/App";

afterEach(cleanup);
const scope = "a".repeat(64);
function mock(data: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(url === "/api/workspace" ? { scope } : data, {
        headers: { "X-Fly-Workspace": scope },
      }),
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
test("仅名称世界可检索、查看状态并进入", async () => {
  history.replaceState(null, "", "/");
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  mock({
    worlds: [{ id: "first", name: "星海", managed: true }],
    issues: [],
  });
  render(<App />);
  expect((await screen.findByRole("heading")).textContent).toContain(
    "世界星图",
  );
  const list = await screen.findByRole("region", { name: "世界列表" });
  const item = within(list).getByRole("button", { name: /星海/ });
  fireEvent.click(item);
  expect(item.getAttribute("aria-pressed")).toBe("true");
  expect(
    (await screen.findByRole("link", { name: /进入世界/ })).getAttribute(
      "href",
    ),
  ).toBe("/workbench?world=first&scope=" + scope);
});
test("工作台缺少世界时保留返回入口", async () => {
  mock({});
  history.replaceState(null, "", "/workbench");
  render(<App />);
  expect((await screen.findByRole("link")).getAttribute("href")).toBe("/");
});

test("不可读取的记录不会被展示成首次创建的空状态", async () => {
  history.replaceState(null, "", "/");
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  mock({
    worlds: [],
    issues: [{ source: "unknown", reason: "版本未知" }],
  });
  render(<App />);
  expect((await screen.findByRole("alert")).textContent).toContain("版本未知");
  expect(screen.queryByText("创建你的第一个世界")).toBeNull();
});
