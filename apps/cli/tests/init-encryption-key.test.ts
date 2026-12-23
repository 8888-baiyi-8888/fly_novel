import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";

// 子进程按路径加载入口。类型导入使测试编译包含该文件，父进程不会执行密钥初始化。
import type {} from "../src/init-encryption-key.js";

async function temporaryHome(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "fly-novel-init-key-"));
  t.after(async () => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true });
  });
  return join(directory, ".fly-novel");
}

function initialize(home: string) {
  // 在独立工作目录启动，覆盖真实 APP_HOME 解析并隔离本机配置。
  return spawnSync(process.execPath, [require.resolve("../src/init-encryption-key.js")], {
    cwd: dirname(home), encoding: "utf8",
  });
}

test("首次初始化创建目录及合法的 32 字节密钥，不输出密钥或创建凭据", async (t) => {
  const home = await temporaryHome(t);
  const result = initialize(home);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
  const key = await readFile(join(home, ".encryption-key"), "utf8");
  assert.match(key, /^[a-f0-9]{64}\n$/);
  assert.equal(Buffer.from(key.trim(), "hex").length, 32);
  assert.deepEqual(await readdir(home), [".encryption-key"]);
});

test("再次初始化拒绝覆盖且保留原密钥和虚构凭据，不输出密钥", async (t) => {
  const home = await temporaryHome(t);
  await mkdir(home);
  const credentials = '{"refs":{"TEST":"fictional-ciphertext"}}\n';
  const credentialsPath = join(home, ".credentials.json");
  await writeFile(credentialsPath, credentials);
  const first = initialize(home);
  assert.ifError(first.error);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stdout, "");
  assert.equal(first.stderr, "");
  const keyPath = join(home, ".encryption-key");
  const original = await readFile(keyPath, "utf8");
  assert.equal(await readFile(credentialsPath, "utf8"), credentials);

  const second = initialize(home);
  assert.ifError(second.error);
  assert.equal(second.status, 1);
  assert.match(second.stderr, /EEXIST/);
  assert.equal(second.stdout, "");
  assert.ok(!second.stderr.includes(original.trim()));
  assert.equal(await readFile(keyPath, "utf8"), original);
  assert.equal(await readFile(credentialsPath, "utf8"), credentials);
});
