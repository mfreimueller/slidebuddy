/** Lets a page tell the app layout which sidebar entry it belongs to (e.g. a course presentation lives under "Courses"). */
export const nav = $state<{ section: string | null }>({ section: null });
