import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildLibrary, bytesOf, contextOf, countOf, mainVersions, parseLibrary, parseTags, readLibrary, refreshLibrary, SHIPPED_LIBRARY } from './ollama-library.mjs';

// Pages in the shape ollama.com served on 2026-12-16 (trimmed, written here; nothing is fetched).
const item = (name, description, chips, pulls, updated) => `
    <li  class="flex items-baseline border-b border-neutral-200 py-6">
      <a href="/library/${name}" class="group w-full space-y-5">
        <div  title="${name}" class="flex flex-col">
          <h2 class="truncate text-xl font-medium"><span class="group-hover:underline truncate">${name}</span></h2>
          <p class="max-w-lg break-words text-neutral-800 text-md">${description}</p>
        </div>
        <div class="flex flex-col space-y-2"><div class="flex flex-wrap space-x-2">
          ${chips.map(c => `<span  class="inline-flex items-center rounded-md bg-[#ddf4ff] px-2 py-0.5 text-xs font-medium">${c}</span>`).join('\n')}
          </div>
          <p class="flex space-x-5">
            <span class="flex items-center"><svg></svg><span >${pulls}</span><span class="hidden sm:flex">&nbsp;Pulls</span></span>
            <span class="flex items-center"><svg></svg><span >93</span><span class="hidden sm:flex">&nbsp;Tags</span></span>
            <span class="flex items-center" title="${updated}"><span class="hidden sm:flex">Updated&nbsp;</span><span >2 years ago</span></span>
          </p>
        </div>
      </a>
    </li>`;
const LIBRARY = `<div id="repo"><ul role="list">${[
  item('llama3.1', 'Llama 3.1 is a new state-of-the-art model from Meta available in 8B, 70B and 405B parameter sizes.', ['tools', '8b', '70b', '405b'], '121.9M', 'Nov 30, 2024 10:34 PM UTC'),
  item('nomic-embed-text', 'A high-performing open embedding model.', ['embedding'], '101.1M', 'Feb 21, 2024 5:26 PM UTC'),
  item('glm-5.3', 'A model in Ollama&#39;s cloud.', ['tools', 'thinking', 'cloud'], '2.1K', 'Dec 1, 2026 1:00 PM UTC'),
].join('')}</ul></div>`;
const version = (name, tag, size, context, inputs = 'Text') => `
          <div class="group px-4 py-3">
            <a href="/library/${name}:${tag}" class="md:hidden flex flex-col space-y-[6px] group">
              <div class="flex items-center font-medium"><span class="group-hover:underline">${name}:${tag}</span></div>
              <div class="flex flex-col text-neutral-500 text-[13px]"><span><span class="font-mono">46e0c10c039e</span> · ${size} · ${context} context window ·
                  <span class="hidden sm:inline">${inputs} input · 2 years ago</span></span></div>
            </a>
            <div class="hidden md:flex"><a href="/library/${name}:${tag}" class="group-hover:underline">${name}:${tag}</a></div>
          </div>`;
const TAGS = [version('llama3.1', 'latest', '4.9GB', '128K'), version('llama3.1', '8b', '4.9GB', '128K'), version('llama3.1', '70b', '43GB', '128K'), version('llama3.1', '405b', '243GB', '128K'), version('llama3.1', '8b-instruct-fp16', '16GB', '128K'), version('llama3.1', '8b-cloud', '-', '128K')].join('');

describe("Ollama's library (for Models for this computer)", () => {
  test('the counts and sizes as the page writes them', () => {
    expect(countOf('121.9M')).toBe(121_900_000);
    expect(countOf('2.1K')).toBe(2100);
    expect(countOf('93')).toBe(93);
    expect(countOf('many')).toBeNull();
    expect(bytesOf('4.9GB')).toBe(4_900_000_000);
    expect(bytesOf('400MB')).toBe(400_000_000);
    expect(bytesOf('-')).toBeNull();
    expect(contextOf('128K')).toBe(131_072);
    expect(contextOf('1M')).toBe(1_048_576);
  });

  test('the list: each model with what it can do, its sizes, pulls and when it changed', () => {
    const models = parseLibrary(LIBRARY);
    expect(models.map(m => m.name)).toEqual(['llama3.1', 'nomic-embed-text', 'glm-5.3']);
    expect(models[0]).toEqual({ name: 'llama3.1', description: 'Llama 3.1 is a new state-of-the-art model from Meta available in 8B, 70B and 405B parameter sizes.', capabilities: ['tools'], sizes: ['8b', '70b', '405b'], pulls: 121_900_000, updated: 'Nov 30, 2024 10:34 PM UTC' });
    expect(models[1].capabilities).toEqual(['embedding']);
    expect(models[2].capabilities).toEqual(['tools', 'thinking', 'cloud']);
    expect(models[2].description).toBe("A model in Ollama's cloud.");
  });

  test("a model's versions: each once, with its download, memory and inputs; the ones a person picks between", () => {
    const versions = parseTags(TAGS, 'llama3.1');
    expect(versions.map(v => v.tag)).toEqual(['latest', '8b', '70b', '405b', '8b-instruct-fp16']);
    expect(versions[1]).toEqual({ tag: '8b', bytes: 4_900_000_000, context: 131_072, inputs: ['text'] });
    const [llama] = parseLibrary(LIBRARY);
    expect(mainVersions(llama, versions).map(v => v.tag)).toEqual(['8b', '70b', '405b']);
    // No sizes named: the latest; never a cloud one.
    expect(mainVersions({ sizes: [] }, versions).map(v => v.tag)).toEqual(['latest']);
    expect(mainVersions({ sizes: ['8b-cloud'] }, [{ tag: '8b-cloud', bytes: 1 }, { tag: 'latest', bytes: 2 }]).map(v => v.tag)).toEqual(['latest']);
  });

  const site = (pages, asked = []) => async url => {
    asked.push(url);
    const page = pages[url];
    return page == null ? { ok: false, status: 404, text: async () => '' } : { ok: true, status: 200, text: async () => page };
  };
  const many = Array.from({ length: 20 }, (_, i) => item(`m${i}`, 'x', ['tools', '1b'], '1K', 'Jan 1, 2026 1:00 PM UTC')).join('');

  test('built afresh: the list, then the versions of each model that changed; a cloud-only model is fetched for nothing', async () => {
    const asked = [];
    const pages = { 'https://ollama.com/library': `<ul>${LIBRARY}${many}</ul>`, 'https://ollama.com/library/llama3.1/tags': TAGS };
    const known = { models: [{ name: 'nomic-embed-text', updated: 'Feb 21, 2024 5:26 PM UTC', versions: [{ tag: 'latest', bytes: 274_000_000 }] }] };
    const lib = await buildLibrary({ fetchImpl: site(pages, asked), known, now: Date.parse('2026-12-16T12:00:00Z') });
    expect(lib.at).toBe('2026-12-16T12:00:00.000Z');
    expect(lib.models.find(m => m.name === 'llama3.1').versions.map(v => v.tag)).toEqual(['8b', '70b', '405b']);
    expect(lib.models.find(m => m.name === 'nomic-embed-text').versions).toEqual([{ tag: 'latest', bytes: 274_000_000 }]);
    expect(lib.models.find(m => m.name === 'glm-5.3').versions).toEqual([]);
    expect(asked).not.toContain('https://ollama.com/library/nomic-embed-text/tags');
    expect(asked).not.toContain('https://ollama.com/library/glm-5.3/tags');
    // A model whose versions cannot be read stays, without sizes.
    expect(lib.models.find(m => m.name === 'm0').versions).toEqual([]);
  });

  test('a page that lists almost nothing is not taken for the library', async () => {
    await expect(buildLibrary({ fetchImpl: site({ 'https://ollama.com/library': LIBRARY }) })).rejects.toThrow('listed only 3');
  });

  const homes = [];
  afterEach(() => { for (const h of homes.splice(0)) fs.rmSync(h, { recursive: true, force: true }); });
  const tempHome = () => { const h = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-lib-')); homes.push(h); return h; };

  test("the copy in use: Golaam's home when newer than the shipped one; refreshed at most once a day, offline keeps the old", async () => {
    const home = tempHome();
    const shipped = path.join(home, 'shipped.json');
    fs.writeFileSync(shipped, JSON.stringify({ at: '2026-12-16T00:00:00.000Z', models: [{ name: 'shipped' }] }));
    expect(readLibrary({ home, shipped }).models[0].name).toBe('shipped');
    // Less than a day old: nothing fetched.
    let fetched = 0;
    const counting = async () => { fetched += 1; throw new Error('offline'); };
    expect((await refreshLibrary({ home, shipped, fetchImpl: counting, now: () => Date.parse('2026-12-16T20:00:00Z') })).models[0].name).toBe('shipped');
    expect(fetched).toBe(0);
    // A day later and offline: the old copy, nothing written.
    expect((await refreshLibrary({ home, shipped, fetchImpl: counting, now: () => Date.parse('2026-12-18T00:00:00Z') })).models[0].name).toBe('shipped');
    expect(fetched).toBe(1);
    expect(fs.existsSync(path.join(home, 'ollama-library.json'))).toBe(false);
    // Online: a newer copy in the home, used from then on.
    const pages = { 'https://ollama.com/library': `<ul>${LIBRARY}${many}</ul>`, 'https://ollama.com/library/llama3.1/tags': TAGS };
    const fresh = await refreshLibrary({ home, shipped, fetchImpl: site(pages), now: () => Date.parse('2026-12-18T00:00:00Z') });
    expect(fresh.models.length).toBe(23);
    expect(readLibrary({ home, shipped }).models.length).toBe(23);
  });

  test('the shipped copy is there and sound: hundreds of models, most with sizes, some that use tools', () => {
    const lib = JSON.parse(fs.readFileSync(SHIPPED_LIBRARY, 'utf8'));
    expect(Number.isNaN(Date.parse(lib.at))).toBe(false);
    expect(lib.models.length).toBeGreaterThan(200);
    expect(lib.models.filter(m => m.versions.length).length).toBeGreaterThan(200);
    expect(lib.models.filter(m => m.capabilities.includes('tools')).length).toBeGreaterThan(80);
    for (const m of lib.models) for (const v of m.versions) expect(v.bytes).toBeGreaterThan(0);
  });
});
