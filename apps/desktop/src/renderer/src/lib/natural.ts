const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** The one order for names in lists: rack-2 before rack-10, and case does not matter. */
export const natural = (a: string, b: string): number => collator.compare(a, b)
export const byName = (a: { name: string }, b: { name: string }): number => natural(a.name, b.name)
