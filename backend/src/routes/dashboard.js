import { Router } from 'express';
<<<<<<< HEAD
import { authenticate, requirePermission } from '../middleware/auth.js';
=======
import { authenticate } from '../middleware/auth.js';
>>>>>>> 0d0f83b7c123d68fd51876797d558934ee37b72e
import { getDashboardSummary } from '../services/dashboardService.js';

/** Dashboard numbers for the signed-in member only; the user id always comes from the session. */
export function createDashboardRouter() {
  const router = Router();
<<<<<<< HEAD
  router.use(authenticate, requirePermission('borrowing:self'));
=======
  router.use(authenticate);
>>>>>>> 0d0f83b7c123d68fd51876797d558934ee37b72e

  router.get('/summary', async (req, res) => {
    res.json(await getDashboardSummary(req.user.id));
  });

  return router;
}
