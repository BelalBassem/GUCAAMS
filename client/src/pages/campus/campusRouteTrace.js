export function animateRoute(points, onFrame) {
  const lengths = points.slice(1).map((point, index) =>
    Math.hypot(...point.map((coordinate, axis) => coordinate - points[index][axis])))
  const total = lengths.reduce((sum, length) => sum + length, 0)
  const duration = Math.min(5800, Math.max(1600, total * 93))
  let start, frame

  function draw(elapsed) {
    let remaining = elapsed * total
    let index = 0
    while (index < lengths.length - 1 && remaining >= lengths[index]) {
      remaining -= lengths[index]
      index++
    }
    const fraction = lengths[index] ? Math.min(remaining / lengths[index], 1) : 1
    const position = points[index].map((value, axis) => value + (points[index + 1][axis] - value) * fraction)
    onFrame(position, index, fraction)
  }

  function advance(now) {
    start ??= now
    const elapsed = Math.min((now - start) / duration, 1)
    draw(elapsed)
    if (elapsed < 1) frame = requestAnimationFrame(advance)
  }

  if (points.length < 2) return () => {}
  if (!total || matchMedia('(prefers-reduced-motion: reduce)').matches) draw(1)
  else {
    draw(0)
    frame = requestAnimationFrame(advance)
  }
  return () => cancelAnimationFrame(frame)
}
