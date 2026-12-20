/**
 * World leaderboards in Firebase (Firestore), the same project and rules as Beat Frets 1.x.
 * Boards for the new charts have their own ids (difficulty "v2-…"), so old 4-lane scores never
 * mix with new ones, and the existing published rules accept them as they are:
 *   pack songs:     pack-<song>__v2-<difficulty>
 *   imported MP3s:  chart-<hash of the notes>__v2-<difficulty> (same notes = same board)
 * One best score per player per board. A score entry stores AP/FC in `stars` (2 = ALL PERFECT,
 * 1 = FULL COMBO), since the rules only allow the 1.x field names.
 */
import type { ChartFile, Difficulty } from '../chart/schema.ts';
import { FIREBASE_CONFIG } from './firebase-config.ts';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
const COLLECTION = 'beatfrets_boards';

export interface BoardRow { id: string; initials: string; score: number; grade: string; accuracy: number; maxCombo: number; fullCombo: boolean; stars?: number; mine?: boolean }

interface Backend {
  uid: string;
  getBoard(id: string): Promise<Record<string, unknown> | null>;
  createBoard(id: string, meta: Record<string, unknown>): Promise<void>;
  getScore(id: string, sid: string): Promise<{ score: number } | null>;
  putScore(id: string, sid: string, entry: Record<string, unknown>): Promise<void>;
  top(id: string, limit: number): Promise<BoardRow[]>;
  above(id: string, score: number): Promise<number>;
}

declare global { interface Window { BeatFretsWorldBackend?: Backend } }

function hash(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/** The board a chart's scores go on. */
export function boardId(songKey: string, difficulty: Difficulty, chart: ChartFile): string {
  const diff = 'v2-' + difficulty;
  if (songKey.startsWith('pack:')) return 'pack-' + songKey.slice(5).replace(/[^a-z0-9-]/gi, '') + '__' + diff;
  if (songKey.startsWith('tutorial:')) return 'lab-' + songKey.slice(9).replace(/[^a-z0-9-]/gi, '') + '__' + diff;
  const text = JSON.stringify(chart.notes) + '|' + JSON.stringify(chart.bpmEvents);
  return 'chart-' + hash(text) + hash('bf' + text).slice(0, 3) + '__' + diff;
}

export const available = () => !!(window.BeatFretsWorldBackend || (FIREBASE_CONFIG && FIREBASE_CONFIG.projectId));

let backendPromise: Promise<Backend> | null = null;
function backend(): Promise<Backend> {
  if (window.BeatFretsWorldBackend) return Promise.resolve(window.BeatFretsWorldBackend);
  if (!available()) return Promise.reject(new Error('World boards are not set up.'));
  if (!backendPromise) backendPromise = firestore().catch((e) => { backendPromise = null; throw e; });
  return backendPromise;
}

async function firestore(): Promise<Backend> {
  const load = (f: string) => import(/* @vite-ignore */ SDK + f);
  const [app, auth, fs] = await Promise.all([load('firebase-app.js'), load('firebase-auth.js'), load('firebase-firestore.js')]);
  const fb = app.initializeApp(FIREBASE_CONFIG, 'beat-frets');
  const a = auth.getAuth(fb);
  const user = a.currentUser || (await auth.signInAnonymously(a)).user;
  const db = fs.getFirestore(fb);
  const boardRef = (id: string) => fs.doc(db, COLLECTION, id);
  const scores = (id: string) => fs.collection(db, COLLECTION, id, 'scores');
  return {
    uid: user.uid,
    async getBoard(id) { const s = await fs.getDoc(boardRef(id)); return s.exists() ? s.data() : null; },
    async createBoard(id, meta) { await fs.setDoc(boardRef(id), { ...meta, created: fs.serverTimestamp() }); },
    async getScore(id, sid) { const s = await fs.getDoc(fs.doc(scores(id), sid)); return s.exists() ? s.data() : null; },
    async putScore(id, sid, entry) { await fs.setDoc(fs.doc(scores(id), sid), { ...entry, at: fs.serverTimestamp() }); },
    async top(id, limit) {
      const q = fs.query(scores(id), fs.orderBy('score', 'desc'), fs.limit(limit));
      return (await fs.getDocs(q)).docs.map((d: { id: string; data(): BoardRow }) => ({ ...d.data(), id: d.id }));
    },
    async above(id, score) {
      const q = fs.query(scores(id), fs.where('score', '>', score));
      return (await fs.getCountFromServer(q)).data().count;
    },
  };
}

const scoreId = (b: Backend, profileId: string) => b.uid + '_' + profileId.replace(/[^a-z0-9]/gi, '').slice(0, 24);

export interface BoardMeta { title: string; songKey: string; difficulty: Difficulty; notes: number; bpm: number; duration: number; kind: string }

export async function submit(o: { board: string; meta: BoardMeta; entry: Record<string, unknown>; profileId: string }): Promise<{ rank: number; improved: boolean; best: number }> {
  const b = await backend();
  if (!(await b.getBoard(o.board))) {
    await b.createBoard(o.board, {
      kind: o.meta.kind, title: o.meta.title.slice(0, 80), songKey: o.meta.songKey.slice(0, 120), difficulty: 'v2-' + o.meta.difficulty,
      lanes: 12, notes: Math.min(5000, o.meta.notes), bpm: Math.round(o.meta.bpm), duration: Math.round(o.meta.duration),
    });
  }
  const sid = scoreId(b, o.profileId);
  const prev = await b.getScore(o.board, sid);
  const score = o.entry.score as number;
  const improved = !prev || score > prev.score;
  if (improved) await b.putScore(o.board, sid, o.entry);
  const best = improved ? score : prev!.score;
  return { rank: (await b.above(o.board, best)) + 1, improved, best };
}

export async function top(board: string, limit = 25): Promise<BoardRow[]> {
  const b = await backend();
  const rows = await b.top(board, limit);
  return rows.map((r) => ({ ...r, mine: r.id.startsWith(b.uid + '_') }));
}
