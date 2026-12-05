export type CourierDirectory = ReadonlyMap<string, string>

export function formatHistoryDate(isoString: string | null | undefined): string {
  if (!isoString) return 'Time not recorded'
  const d = new Date(isoString)
  if (Number.isNaN(d.getTime())) return 'Time not recorded'
  return d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

/** Last four characters of an identifier, so support can still correlate a row without showing a full UUID. */
function shortRef(id: string): string {
  return id.length > 4 ? `…${id.slice(-4)}` : id
}

export function courierLabel(sub: string | null | undefined, directory?: CourierDirectory): string {
  if (!sub) return 'Unassigned'
  return directory?.get(sub) ?? `Courier ${shortRef(sub)}`
}

export function actorLabel(
  sub: string | null | undefined,
  role: string | null | undefined,
  currentSubject: string | null | undefined,
): string {
  if (sub && currentSubject && sub === currentSubject) return 'You'
  const roleName = role ? role.charAt(0) + role.slice(1).toLowerCase() : 'Staff member'
  return sub ? `${roleName} ${shortRef(sub)}` : roleName
}

const REASON_LABELS: Record<string, string> = {
  INITIAL_CREATION: 'Parcel created',
}

/** Maps machine reasons such as INITIAL_CREATION to readable text; free-text reasons pass through unchanged. */
export function reasonLabel(reason: string): string {
  const known = REASON_LABELS[reason]
  if (known) return known
  if (/^[A-Z0-9]+(_[A-Z0-9]+)*$/.test(reason)) {
    const words = reason.toLowerCase().replace(/_/g, ' ')
    return words.charAt(0).toUpperCase() + words.slice(1)
  }
  return reason
}

export function courierDirectoryFrom(couriers: ReadonlyArray<{ courierSub: string; fullName: string }>): CourierDirectory {
  return new Map(couriers.map(c => [c.courierSub, c.fullName]))
}
