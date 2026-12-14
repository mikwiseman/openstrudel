import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Store } from "./store.js";
import type { ProjectChecks } from "./github.js";
import { HomeError } from "./home.js";

const key = "mobile.readers.v1";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const grant = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  projects: z.array(z.string().max(64)).max(250),
  news: z.array(z.string().max(80)).max(32),
}).strict();
// Keep the selected repository with each project ID. The registry may reuse
// a slug after a rename, a removal or an installation change.
type Reader = z.infer<typeof grant> & { id: string; credentials: string[]; repositories?: Record<string,string> };
const edit = grant.extend({revision:z.string().regex(/^[a-f0-9]{64}$/).optional()});
type Catalog = Record<string, { name?: string; repo: string }>;

export const sharingEnabled = () => !!process.env.OPENSTRUDEL_EMAIL_SIGNER && process.env.OPENSTRUDEL_MEMBER_EMAIL === "1";
const readers = (store: Store): Reader[] => JSON.parse(store.getSetting(key) ?? "[]");
const save = (store: Store, items: Reader[]) => store.setSetting(key, JSON.stringify(items));

/** Keep read-only credentials out of mobile.tokens, so no regular Home route can ever authenticate them. */
export function readerId(store: Store, emailHash: string): string | undefined {
  return readers(store).find(r => hash(r.email) === emailHash)?.id;
}

export function registerReader(store: Store, id: string, credential: string) {
  const members = readers(store);
  const reader = members.find(r => r.id === id);
  if (!reader) throw new HomeError("Access ended.", 403);
  reader.credentials = [...reader.credentials, hash(credential)].slice(-8);
  save(store, members);
}

export function authenticatedReader(store: Store, token: string) {
  if (!token || !sharingEnabled()) return;
  const digest = hash(token);
  return readers(store).find(r => r.credentials.includes(digest));
}

export function forgetReaderDevice(store: Store, token: string) {
  const digest = hash(token);
  save(store, readers(store).map(r => ({...r, credentials:r.credentials.filter(c => c !== digest)})));
}

function grantedProjects(reader: Reader, registry: Catalog) {
  return reader.projects.filter(id => registry[id]?.repo && reader.repositories?.[id] === registry[id]!.repo.toLowerCase());
}

/** Recheck access after GitHub replies. A grant or the repository behind its ID
 * can change during the lookup. Only the state belongs on a shared phone. */
export async function sharedChecks(
  store: Store, token: string, id: string, catalog: () => Catalog,
  lookup: (id: string) => Promise<ProjectChecks | null>,
) {
  const allowedRepo = () => {
    const reader = authenticatedReader(store, token);
    const registry = catalog();
    return reader && grantedProjects(reader, registry).includes(id) ? registry[id]?.repo.toLowerCase() : undefined;
  };
  const repo = allowedRepo();
  if (!repo) return null;
  const result = await lookup(id);
  if (allowedRepo() !== repo || result?.repo.toLowerCase() !== repo) return null;
  const known = ["passed","running","failed","incomplete","none"];
  return {state: known.includes(result.state) ? result.state : "unavailable"};
}

export function manageReaders(store: Store, registry: Catalog, input?: unknown, remove?: string) {
  if (!sharingEnabled()) throw new HomeError("Email sharing is unavailable on this Home.", 403);
  const projects = Object.entries(registry).map(([id, app]) => ({id, name:app.name ?? id, repo:app.repo}));
  const news = store.db.prepare(`SELECT DISTINCT c.id, p.name FROM conversations c JOIN employee_profiles p ON p.id=c.profile_id
    WHERE EXISTS (SELECT 1 FROM messages WHERE conversation_id=c.id AND story_json IS NOT NULL AND hidden=0)`).all() as {id:string; name:string}[];
  const items = readers(store);
  // Device activity must not invalidate an owner's open form. Scope changes,
  // revocation and replacing a project must invalidate it.
  const revision = () => hash(JSON.stringify([
    projects.map(p=>[p.id,p.repo]).sort(), news.map(n=>n.id).sort(),
    items.map(({id,projects,news,repositories})=>[id,projects,news,repositories]),
  ]));
  if (input !== undefined) {
    const parsed = edit.safeParse(input);
    if (!parsed.success) throw new HomeError("Check the email address and selection.");
    if (parsed.data.revision !== undefined && parsed.data.revision !== revision())
      throw new HomeError("Access changed. Reopen People to review the current selection.",409);
    const {email, projects: selected, news: desks} = parsed.data;
    if ((!selected.length && !desks.length) || selected.some(id=>!projects.some(p=>p.id===id)) || desks.some(id=>!news.some(n=>n.id===id)))
      throw new HomeError("Select an available project or news feed.");
    const current = items.find(r=>r.email===email);
    const scopes = {
      projects:[...new Set(selected)], news:[...new Set(desks)],
      repositories:Object.fromEntries(selected.map(id=>[id,registry[id]!.repo.toLowerCase()])),
    };
    if (current) Object.assign(current,scopes);
    else items.push({id:randomBytes(16).toString("hex"),email,...scopes,credentials:[]});
    save(store,items);
  }
  if (remove) {
    const index = items.findIndex(r=>r.id===remove);
    if (index < 0) throw new HomeError("Access already removed.",404);
    items.splice(index,1);
    save(store,items);
  }
  return {projects,news,revision:revision(),members:items.map(reader=>({
    id:reader.id,email:reader.email,devices:reader.credentials.length,
    projects:grantedProjects(reader,registry),news:reader.news.filter(id=>news.some(desk=>desk.id===id)),
  }))};
}

/** Explicit projection only. Never return prompts, chat replies, files, goals, build logs, tokens or private URLs. */
export function sharedContent(store: Store, reader: Reader, registry: Catalog) {
  const projects = grantedProjects(reader,registry).flatMap(id=>{
    const app = registry[id];
    if (!app) return [];
    const latest = store.db.prepare("SELECT state, updated_at AS updatedAt FROM app_jobs WHERE app_id=? AND repo=? ORDER BY updated_at DESC LIMIT 1").get(id,app.repo);
    return [{id,name:app.name ?? id,state:latest?.state ?? null,updatedAt:latest?.updatedAt ?? null}];
  });
  const stories = reader.news.flatMap(conversation => {
    const rows = store.db.prepare(`SELECT id, story_json, created_at FROM messages WHERE conversation_id=? AND story_json IS NOT NULL AND hidden=0
      ORDER BY created_at DESC, rowid DESC LIMIT 160`).all(conversation);
    const seen = new Set<string>();
    return rows.flatMap(row=>{
      const story = JSON.parse(String(row.story_json));
      if (seen.has(story.id)) return [];
      seen.add(story.id);
      return [{id:String(row.id),title:story.title,summary:story.summary,body:story.body,section:story.section,at:String(row.created_at)}];
    });
  });
  return {projects,stories};
}
