import { Router } from 'express';
import { withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';
import { parseOrThrow, passwordChangeSchema, profileUpdateSchema } from '../utils/validation.js';
import { newCsrfToken, setCsrfCookie, setSessionCookie } from '../utils/cookies.js';
import { hashPassword, verifyPassword } from '../services/passwordService.js';
import { createSession, revokeAllSessionsForUser, signSessionToken } from '../services/sessionService.js';
import { getPublicUserById, getUserInterests, replaceUserInterests, updateProfile } from '../services/userService.js';
import { authenticate } from '../middleware/auth.js';
import { recordAuditSafe } from '../services/auditService.js';

export function createProfileRouter(limiters) {
  const router = Router();
  router.use(authenticate);

  router.get('/', (req, res) => {
    res.json({ user: req.user });
  });

  router.get('/interests', async (req, res) => {
    res.json(await getUserInterests(req.user.id));
  });

  // Members may change full name, email and phone only. The username is permanent.
  router.patch('/', async (req, res) => {
    if (req.body && Object.hasOwn(req.body, 'username')) {
      throw new HttpError(400, 'Username cannot be changed.', {
        code: 'USERNAME_PERMANENT',
        fieldErrors: { username: 'Username cannot be changed.' },
      });
    }
    const { interestCategoryIds, ...changes } = parseOrThrow(profileUpdateSchema, req.body);
    const user = await withTransaction(async (client) => {
      const run = client.query.bind(client);
      const currentUser = Object.keys(changes).length > 0
        ? await updateProfile(req.user.id, changes, run)
        : await getPublicUserById(req.user.id, run);
      if (interestCategoryIds !== undefined) {
        await replaceUserInterests(req.user.id, interestCategoryIds, run);
      }
      return currentUser;
    });
    res.json({
      user,
      ...(interestCategoryIds !== undefined ? { interestCategoryIds } : {}),
      message: 'Profile updated.',
    });
  });

  router.post('/password', limiters.passwordChange, async (req, res) => {
    const data = parseOrThrow(passwordChangeSchema, req.body);
    const userId = req.user.id;

    const sessionId = await withTransaction(async (client) => {
      const run = (text, params) => client.query(text, params);

      const { rows } = await client.query('SELECT password AS password_hash FROM "LibTrack".libtrack_user WHERE user_id = $1 FOR UPDATE', [userId]);
      const currentHash = rows[0].password_hash;

      if (!(await verifyPassword(data.currentPassword, currentHash))) {
        throw new HttpError(400, 'Your current password is incorrect.', {
          code: 'INVALID_CURRENT_PASSWORD',
          fieldErrors: { currentPassword: 'Your current password is incorrect.' },
        });
      }
      if (await verifyPassword(data.newPassword, currentHash)) {
        throw new HttpError(400, 'Choose a password you have not used for this account right now.', {
          code: 'PASSWORD_UNCHANGED',
          fieldErrors: { newPassword: 'The new password must be different from your current password.' },
        });
      }

      await client.query('UPDATE "LibTrack".libtrack_user SET password = $2 WHERE user_id = $1', [
        userId,
        await hashPassword(data.newPassword),
      ]);

      // Invalidate every existing session (all devices), then start a fresh one for this browser
      // so the person is not thrown out of the page they just used.
      await revokeAllSessionsForUser(userId, 'PASSWORD_CHANGED', run);
      return createSession(userId, { userAgent: req.get('user-agent'), ip: req.ip }, run);
    });

    await recordAuditSafe({ category: 'SECURITY', action: 'PASSWORD_CHANGED', actorUserId: userId, ip: req.ip });
    setSessionCookie(res, signSessionToken(sessionId, userId));
    setCsrfCookie(res, newCsrfToken());
    res.json({
      user: await getPublicUserById(userId),
      message: 'Password changed. You have been signed out on all other devices.',
    });
  });

  return router;
}
