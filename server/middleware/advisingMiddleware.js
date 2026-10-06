// Restricts a route to advisors who are currently in the advising system (#11, #12). A removed
// advisor can still log in but cannot use advising features. Use after requireAuth and
// requireRole('advisor'), e.g.
// router.get('/', requireAuth, requireRole('advisor'), requireAdvisingMember, handler)
export function requireAdvisingMember(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (req.user.advisingMembership?.isMember !== true) {
    return res.status(403).json({ error: 'You are not a member of the advising system' });
  }
  next();
}
