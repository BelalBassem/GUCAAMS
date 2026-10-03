import { cn } from '../../utils/cn.js'

/**
 * White surface with a border.
 *
 * <Card>
 *   <Card.Header title="Instructors" actions={<Button size="sm">Edit</Button>} />
 *   <Card.Body>...</Card.Body>
 *   <Card.Footer>...buttons...</Card.Footer>
 * </Card>
 *
 * flush: clips children to the rounded corners (for a table that fills the card).
 */
export default function Card({ as: Tag = 'section', flush = false, className, children, ...rest }) {
  return (
    <Tag className={cn('min-w-0 rounded-lg border border-line bg-surface shadow-xs', flush && 'overflow-hidden', className)} {...rest}>
      {children}
    </Tag>
  )
}

function CardHeader({ title, description, actions, className, children }) {
  return (
    <div className={cn('flex min-h-14 items-center justify-between gap-3 border-b border-line px-5 py-3', className)}>
      <div className="min-w-0">
        {title ? <h2 className="text-section font-semibold text-ink-strong">{title}</h2> : null}
        {description ? <p className="text-small text-ink-muted">{description}</p> : null}
        {children}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  )
}

function CardBody({ dense = false, className, children }) {
  return <div className={cn(dense ? 'p-4' : 'p-5', className)}>{children}</div>
}

function CardFooter({ className, children }) {
  return (
    <div className={cn('flex items-center justify-end gap-2 rounded-b-lg border-t border-line bg-surface-sunken px-5 py-3', className)}>
      {children}
    </div>
  )
}

Card.Header = CardHeader
Card.Body = CardBody
Card.Footer = CardFooter
