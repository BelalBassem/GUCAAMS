export function groupSchedulingUnavailable(req, res) {
  return res.status(501).json({
    error: 'Group-based templates, assignments and schedules are unavailable until course offering groups and meetings are implemented.',
    code: 'GROUP_SCHEDULING_UNAVAILABLE',
  });
}
