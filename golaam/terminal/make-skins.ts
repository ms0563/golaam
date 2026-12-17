// Writes skins/<id>.json, the terminal's theme file for each of Golaam's skins (skins.ts).
// Run after changing a skin:  bun golaam/terminal/make-skins.ts
import fs from "node:fs"
import path from "node:path"
import { SKINS, themeFile, themeList } from "./skins"

const dir = path.join(import.meta.dirname, "skins")
fs.mkdirSync(dir, { recursive: true })
for (const skin of SKINS) fs.writeFileSync(path.join(dir, `${skin.id}.json`), JSON.stringify(themeFile(skin), null, 2) + "\n")
// The launcher reads this for the theme list (open-terminal.ps1: OPENCODE_THEME_LIST).
fs.writeFileSync(path.join(dir, "list.txt"), themeList() + "\n")
console.log(`wrote ${SKINS.length} skins and list.txt to ${dir}`)
