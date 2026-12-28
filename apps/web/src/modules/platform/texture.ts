// 原始文件始终留在浏览器。只传递固定尺寸的 RGB 数据，不传路径、元数据或编码图片。
export async function readTexture(file: File) {
  if (!file.size || file.size > 8 * 1024 * 1024)
    throw new Error("请选择 8 MB 以内的非空图片。");
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const matches = (...bytes: number[]) =>
    bytes.every((byte, index) => header[index] === byte);
  const valid =
    (file.type === "image/png" && matches(137, 80, 78, 71, 13, 10, 26, 10)) ||
    (file.type === "image/jpeg" && matches(255, 216, 255)) ||
    (file.type === "image/webp" &&
      matches(82, 73, 70, 70) &&
      String.fromCharCode(...header.slice(8)) === "WEBP");
  if (!valid)
    throw new Error("请使用格式与内容一致的 PNG、JPEG 或 WebP 图片。");
  const image = await createImageBitmap(file, {
    resizeWidth: 384,
    resizeHeight: 192,
    resizeQuality: "high",
  });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 384;
    canvas.height = 192;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("当前浏览器无法处理图片。");
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, 384, 192);
    let rgb = "";
    for (let i = 0; i < data.length; i += 4)
      rgb += String.fromCharCode(data[i], data[i + 1], data[i + 2]);
    return btoa(rgb);
  } finally {
    image.close();
  }
}
