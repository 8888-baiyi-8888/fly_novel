import { expect, test } from "vitest";
import { terrain, appearance } from "../art";
test("同一标识的星球可复现，不同世界有独立地表", () => {
  const map = terrain("fog", 96);
  expect(map).toEqual(terrain("fog", 96));
  expect(terrain("sea", 96)).not.toEqual(map);
  expect(appearance("fog").seed).not.toBe(appearance("sea").seed);
});
