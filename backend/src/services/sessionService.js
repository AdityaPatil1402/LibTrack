import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';

const JWT_OPTIONS = { algorithm: 'HS256', issuer: 'libtrack' };
const JWT_LIFETIME = '7d'; // outer bound only; the 30-minute inactivity rule is enforced from the database

// Sessions are process-local. Restarting the API signs users out.
const sessions = new Map();
export const getInactivityMinutes = async () => 30;
const timeout = 30 * 60 * 1000;
setInterval(() => {
  for (const [id, session] of sessions) {
    if (Date.now()-session.last >= timeout) sessions.delete(id);
  }
}, timeout).unref();

// ---- JWT ---------------------------------------------------------------------------------------
export function signSessionToken(sessionId, userId) {
  return jwt.sign({ sid: sessionId }, env.jwtSecret, {
    ...JWT_OPTIONS,
    subject: String(userId),
    expiresIn: JWT_LIFETIME,
  });
}

/** Returns { sessionId, userId } or null if the token is missing, forged, malformed or expired. */
export function readSessionToken(token) {
  try {
    const payload = jwt.verify(token, env.jwtSecret, { algorithms: [JWT_OPTIONS.algorithm], issuer: JWT_OPTIONS.issuer });
    const userId = payload.sub;
    if (typeof payload.sid !== 'string' || typeof userId !== 'string' || !userId) return null;
    return { sessionId: payload.sid, userId };
  } catch {
    return null;
  }
}

// ---- Sessions ----------------------------------------------------------------------------------
export async function createSession(userId) {
  const id = randomUUID();
  sessions.set(id,{userId,last:Date.now()});
  return id;
}

export async function validateAndTouchSession(id,userId) {
  const session=sessions.get(id);
  if (!session || session.userId!==userId) return {status:'invalid'};
  if (Date.now()-session.last>=timeout) {
    sessions.delete(id);
    return {status:'expired'};
  }
  const {rows}=await query(`SELECT u.user_id AS id,u.name AS full_name,u.username,
    u.email,u.phone,upper(r.role_name) AS role FROM "LibTrack".libtrack_user u
    JOIN "LibTrack".role r USING(role_id) WHERE user_id=$1`,[userId]);
  if(!rows.length || !sessions.has(id)) return {status:'invalid'};
  session.last=Date.now();
  return {status:'ok',user:rows[0]};
}

export async function revokeSession(id) { sessions.delete(id); }
export async function revokeAllSessionsForUser(userId) {
  let count=0;
  for(const [id,session] of sessions) {
    if(session.userId===userId && sessions.delete(id)) count++;
  }
  return count;
}
export const activeSessions = userId => [...sessions.values()].filter(s=>s.userId===userId && Date.now()-s.last<timeout).length;
