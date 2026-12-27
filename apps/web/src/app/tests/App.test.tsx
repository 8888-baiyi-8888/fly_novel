// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { App } from "@/app/App";

afterEach(cleanup);

test.each([
  ["/", "Fly Novel", "/workbench"],
  ["/workbench", "新版工作台", "/"],
])("%s 显示当前入口及返回链接", (path, title, target) => {
  history.replaceState(null, "", path);
  render(<App />);
  expect(screen.getByRole("heading").textContent).toBe(title);
  expect(screen.getByRole("link").getAttribute("href")).toBe(target);
});
