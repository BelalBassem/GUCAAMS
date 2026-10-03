import jwt from 'jsonwebtoken';
import User from '../models/userModel.js';

// Protects a route: requires "Authorization: Bearer <token>" from login and an active account.
// The user is loaded from the database on every request, so role changes, deactivation,
// logout and password resets apply immediately. On success the logged-in user is available as req.user.
export async function requireAuth(req, res, next) {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set');

  let payload;
  try {
    payload = jwt.verify(token, secret);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  const user = await User.findById(payload.sub).select('+tokenVersion');
  // Token issued before the last logout/password reset (or before versioning existed)
  if (!user || payload.ver !== user.tokenVersion) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  if (!user.isActive) {
    return res.status(403).json({ error: 'Account is deactivated' });
  }

  req.user = user;
  next();
}

// Restricts a route to the given roles. Use after requireAuth, e.g.
// router.patch('/:id/status', requireAuth, requireRole('administrator'), handler)
export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to perform this action' });
    }
    next();
  };
}
