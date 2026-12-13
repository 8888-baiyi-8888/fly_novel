import { copyFile } from 'node:fs/promises'

for (const path of ['index.html', 'workspace.html', 'src/pages/platform/world-list/styles.css', 'src/pages/platform/tasks/styles.css', 'src/pages/platform/settings/styles.css', 'src/pages/world/styles.css', 'src/pages/novel/styles.css']) {
  await copyFile(new URL(path, import.meta.url), new URL(`dist/${path.replace(/^src\//, '')}`, import.meta.url))
}
