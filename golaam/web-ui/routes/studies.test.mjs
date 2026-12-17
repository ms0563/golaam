import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStudiesRoutes, readYou, youFile } from './studies.mjs';

// Board "Applications: find, check, track" (3.1, step 2a): the study profile, in its own file
// beside Job search's (<home>/job-search/studies/you.json), which no Job search command reads,
// changes or deletes. Each field is the student's own words, in any language.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-studies-'));
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));
const NOW = new Date(2026, 9, 20, 15, 0).getTime();
const routes = createStudiesRoutes({ home, readJson: async req => req.body, now: () => NOW });
const call = async (method, url, body) => {
  let status, out;
  const res = { writeHead: s => { status = s; }, end: t => { out = JSON.parse(t); } };
  const handled = await routes.handle({ method, body }, res, new URL(`http://x${url}`));
  return handled ? { status, ...out } : null;
};

describe('the study profile', () => {
  test('nothing yet', async () => {
    expect(await call('GET', '/api/studies/you')).toEqual({ status: 200, ok: true, you: {} });
    expect(readYou(home)).toEqual({});
  });

  test('saved in its own file, in the words given, trimmed', async () => {
    const a = await call('PUT', '/api/studies/you', { citizenship: '  Bangladesh ', now: 'finishing HSC (science) in 2027', field: 'কম্পিউটার বিজ্ঞান', unknown: 'dropped', budget: '' });
    expect(a.status).toBe(200);
    expect(a.you).toEqual({ citizenship: 'Bangladesh', now: 'finishing HSC (science) in 2027', field: 'কম্পিউটার বিজ্ঞান', updated: NOW });
    expect(youFile(home)).toBe(path.join(home, 'job-search', 'studies', 'you.json'));
    expect(JSON.parse(fs.readFileSync(youFile(home), 'utf8'))).toEqual(a.you);
  });

  test('a change keeps the other fields; an empty one removes that field', async () => {
    const a = await call('PUT', '/api/studies/you', { tests: 'IELTS 7.0', now: '' });
    expect(a.you).toEqual({ citizenship: 'Bangladesh', field: 'কম্পিউটার বিজ্ঞান', tests: 'IELTS 7.0', updated: NOW });
  });

  test('refused: too long, control characters, not words', async () => {
    expect((await call('PUT', '/api/studies/you', { results: 'x'.repeat(201) })).status).toBe(400);
    expect((await call('PUT', '/api/studies/you', { results: 'GPA\u0000 5' })).status).toBe(400);
    expect((await call('PUT', '/api/studies/you', { results: 5 })).status).toBe(400);
    expect((await call('PUT', '/api/studies/you', 'just text')).status).toBe(400);
    expect(readYou(home).tests).toBe('IELTS 7.0');
  });

  test('a broken file reads as nothing yet, and is written whole again', async () => {
    fs.writeFileSync(youFile(home), '{ half');
    expect(readYou(home)).toEqual({});
    expect((await call('PUT', '/api/studies/you', { citizenship: 'Kenya' })).you).toEqual({ citizenship: 'Kenya', updated: NOW });
  });

  test('leaves every other address alone', async () => {
    expect(await call('GET', '/api/studies/other')).toBeNull();
    expect(await call('DELETE', '/api/studies/you')).toBeNull();
  });
});
