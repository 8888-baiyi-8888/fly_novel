import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@/app/App";

const root = document.getElementById("root");
if (!root) throw new Error("缺少工作台挂载点");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
// 从浏览器页面缓存返回时重新占用窗口身份并核实目录。
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
