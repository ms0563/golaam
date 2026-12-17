// Makes the copy of Ollama's library that ships with Golaam (web-ui/routes/ollama-library.json), for
// Models for this computer (web-ui/routes/ollama-library.mjs says why and how). Run it before a release:
//
//   bun golaam/scripts/ollama-library.mjs
//
// It reads https://ollama.com/library and each model's versions page (4 at a time; a model unchanged since
// the copy already here keeps its versions without a fetch), and writes the file only when it read the list.
import fs from 'node:fs';
import { buildLibrary, readLibrary, SHIPPED_LIBRARY } from '../web-ui/routes/ollama-library.mjs';

const known = readLibrary({ home: null });
const library = await buildLibrary({ known });
const sized = library.models.filter(m => m.versions.length).length;
fs.writeFileSync(SHIPPED_LIBRARY, `${JSON.stringify(library, null, 0)}\n`);
console.log(`${library.models.length} models (${sized} with sizes) → ${SHIPPED_LIBRARY}`);
