/** Bring a newly opened task into view without animating for people who prefer reduced motion. */
export function focusTaskHeading(heading: HTMLElement | null) {
  if (!heading) return
  heading.focus({ preventScroll: true })
  const animate = window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
  heading.scrollIntoView?.({ behavior: animate ? 'smooth' : 'instant', block: 'nearest' })
}
