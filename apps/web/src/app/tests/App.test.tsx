// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "@/app/App";

afterEach(cleanup);

afterEach(() => {
  vi.unstubAllGlobals();
});
test("仅名称世界可检索、查看状态并进入", async () => {
  history.replaceState(null, "", "/");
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
