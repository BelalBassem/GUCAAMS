import { readPendingWork } from './pendingWorkService.js';

// #122: the Coordinator pending-work dashboard. Read-only; the route allows Coordinators only.
export async function getPendingWorkHandler(req, res, next) {
  // The dashboard takes no filters, so an unexpected query is refused rather than ignored.
  if (Object.keys(req.query ?? {}).length) {
    return res.status(400).json({ error: 'This endpoint does not accept query parameters', code: 'INVALID_QUERY' });
  }
  try {
    return res.json(await readPendingWork({ asOf: new Date() }));
  } catch (error) {
    return next(error); // the shared handler in server.js answers 500 without leaking details
  }
}
