import { copyFile } from 'node:fs/promises'

for (const path of ['index.html', 'src/pages/platform/world-list/styles.css']) {
  await copyFile(new URL(path, import.meta.url), new URL(`dist/${path.replace(/^src\//, '')}`, import.meta.url))
}
