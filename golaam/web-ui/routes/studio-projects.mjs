// ─────────────────────────────────────────────────────────────────────────────
// Studio's projects, for the page (decisions/0004, slice 4a)
// ─────────────────────────────────────────────────────────────────────────────
//   GET  /api/studio/projects               every project, newest work first, and
//                                           Studio's own folder (the Desk's box works there)
//   GET  /api/studio/footage                the creator's footage in every project
//   POST /api/studio/projects {name}        a new one (a folder, and a workspace
//                                           so its chat works there)
//   GET  /api/studio/projects/<id>          one, with its media and how each was made
//   GET  /api/studio/projects/<id>/words?file=<rel>
//                                           a recording's words with their times
//                                           (Listen's name.words.json)
//   POST /api/studio/projects/<id>/plan     {file, cuts, pause}: what that edit would
//                                           keep, before anything is made (the Edit room)
//   POST /api/studio/projects/<id>/cut      {file, cuts, captions, pause, clean}: an edit
//   POST /api/studio/projects/<id>/clips    {file, clips, shape, captions, clean}: clips
// The cut and the clips are engines/wordEdit.ts, the same work the chat's
// EditRecording tool does: one road. Everything stays inside the project's
// folder; a file named outside it is refused.
// ─────────────────────────────────────────────────────────────────────────────

import path from 'node:path';
import { createProject, footageInProjects, listProjects, projectFile, readProjectDetail } from '../studio-projects.mjs';

const editing = () => import('../../engines/wordEdit.ts');

/**
 * @param {{ home: string, readJson: (req: any) => Promise<any>, addWorkspace?: (dir: string) => any, edit?: () => Promise<any> }} options
 */
export function createStudioProjectRoutes({ home, readJson, addWorkspace, edit = editing }) {
  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const withPaths = project => project && { ...project, media: project.media.map(m => ({ ...m, path: path.join(project.path, ...m.rel.split('/')) })) };

  async function transcriptOf(id, rel) {
    const file = projectFile(home, id, rel);
    if (!file) return { error: 'There is no such recording in this project.' };
    const stem = path.basename(file).replace(/\.[^.]+$/, '');
    const words = projectFile(home, id, `transcripts/${stem}.words.json`);
    if (!words) return { file, error: `There are no words for ${path.basename(file)} yet: ask Golaam to listen to it first.` };
    const { readTranscript } = await edit();
    return { file, transcript: await readTranscript(words) };
  }

  async function handle(req, res, url) {
    if (url.pathname === '/api/studio/footage' && req.method === 'GET') {
      json(res, 200, { ok: true, footage: await footageInProjects(home) });
      return true;
    }
    if (!url.pathname.startsWith('/api/studio/projects')) return false;
    const parts = url.pathname.split('/').slice(4).map(decodeURIComponent);
    const [id, what] = parts;

    if (!id && req.method === 'GET') {
      json(res, 200, { ok: true, projects: await listProjects(home), studio: path.join(home, 'studio') });
      return true;
    }
    if (!id && req.method === 'POST') {
      const body = await readJson(req).catch(() => null);
      const made = await createProject({ home, name: body?.name, addWorkspace });
      json(res, made.error ? 400 : 200, made.error ? { ok: false, error: made.error } : { ok: true, project: made.project });
      return true;
    }
    if (id && !what && req.method === 'GET') {
      const project = await readProjectDetail(home, id);
      json(res, project ? 200 : 404, project ? { ok: true, project: withPaths(project) } : { ok: false, error: 'No such project.' });
      return true;
    }
    if (id && what === 'words' && req.method === 'GET') {
      const found = await transcriptOf(id, url.searchParams.get('file'));
      if (found.error) { json(res, 404, { ok: false, error: found.error }); return true; }
      const { words, segments, duration, language, engine } = found.transcript;
      json(res, 200, { ok: true, words, segments, duration, ...(language ? { language } : {}), ...(engine ? { engine } : {}) });
      return true;
    }
    if (id && what === 'plan' && req.method === 'POST') {
      const body = await readJson(req).catch(() => null);
      const found = await transcriptOf(id, body?.file);
      if (found.error) { json(res, 400, { ok: false, error: found.error }); return true; }
      const { editSummary, DEFAULT_PAUSES } = await edit();
      const maxPause = typeof body.pause === 'number' && body.pause > 0 ? body.pause : DEFAULT_PAUSES.maxPause;
      const plan = editSummary(found.transcript.words, found.transcript.duration, Array.isArray(body.cuts) ? body.cuts : [], { maxPause, keepPause: Math.min(DEFAULT_PAUSES.keepPause, maxPause) });
      json(res, 200, { ok: true, ...plan });
      return true;
    }
    if (id && (what === 'cut' || what === 'clips') && req.method === 'POST') {
      const body = await readJson(req).catch(() => null);
      const found = await transcriptOf(id, body?.file);
      if (found.error) { json(res, 400, { ok: false, error: found.error }); return true; }
      const project = await readProjectDetail(home, id);
      const { cutByWords, makeClips, DEFAULT_PAUSES } = await edit();
      try {
        if (what === 'cut') {
          const maxPause = typeof body.pause === 'number' && body.pause > 0 ? body.pause : DEFAULT_PAUSES.maxPause;
          const made = await cutByWords({ file: found.file, transcript: found.transcript, cuts: Array.isArray(body.cuts) ? body.cuts : [], pauses: { maxPause, keepPause: Math.min(DEFAULT_PAUSES.keepPause, maxPause) }, captions: body.captions ?? 'file', clean: body.clean === true, folder: path.join(project.path, 'edits') });
          json(res, 200, { ok: true, made });
        } else {
          const made = await makeClips({ file: found.file, transcript: found.transcript, clips: Array.isArray(body.clips) ? body.clips : [], shape: body.shape ?? 'tall', captions: body.captions ?? 'burn', clean: body.clean === true, folder: path.join(project.path, 'clips') });
          json(res, 200, { ok: true, made });
        }
      } catch (error) {
        json(res, 400, { ok: false, error: error?.message ?? String(error) });
      }
      return true;
    }
    json(res, 404, { ok: false, error: 'Unknown Studio request.' });
    return true;
  }

  return { handle };
}
