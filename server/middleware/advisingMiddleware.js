// Restricts a route to advisors: staff members currently added to the advising system (#11, #12).
// Staff who were removed, or never added, have the role 'staff' and are refused. Use after requireAuth, e.g.
// router.get('/', requireAuth, requireRole('advisor'), requireAdvisingMember, handler)
export function requireAdvisingMember(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (req.user.role !== 'advisor') {
    return res.status(403).json({ error: 'You are not a member of the advising system' });
  }
  next();
}
