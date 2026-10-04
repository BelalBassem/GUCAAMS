import { requireAuth } from '../middleware/authMiddleware.js';

// Keep the existing server.js import name while sharing the same JWT,
// account-status, and token-version checks as the other protected routes.
export const authenticate = requireAuth;

export function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  if (req.user.role !== 'administrator') {
    return res.status(403).json({ error: 'Administrator access required' });
  }

  return next();
}
