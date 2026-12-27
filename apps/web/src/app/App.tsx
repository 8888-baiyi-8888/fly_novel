import { Atlas } from "@/modules/platform/Atlas";
import styles from "./App.module.css";

export function App() {
  if (location.pathname !== "/workbench") return <Atlas />;
  const id = new URLSearchParams(location.search).get("world");
  if (id) return <Atlas inside={id} />;
  return (
    <main className={styles.panel}>
      <h1>新版工作台</h1>
      <a href="/">返回首页</a>
    </main>
  );
}
