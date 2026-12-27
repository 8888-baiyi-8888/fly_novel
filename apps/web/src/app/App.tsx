import styles from "./App.module.css";

export function App() {
  const inside = location.pathname === "/workbench";
  return (
    <main className={styles.panel}>
      <p>FLY NOVEL</p>
      <h1>{inside ? "新版工作台" : "Fly Novel"}</h1>
      <p>工程预览 · 创作功能请使用旧版</p>
      <a href={inside ? "/" : "/workbench"}>
        {inside ? "返回首页" : "进入工作台"}
      </a>
    </main>
  );
}
