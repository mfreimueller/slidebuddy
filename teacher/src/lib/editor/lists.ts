import type { ListData } from './blocks';

/** One editable line of a list: depth 0 is a top-level item, 1 a sub-item. */
export interface ListRow {
	text: string;
	depth: 0 | 1;
}

export function flattenList(list: ListData): ListRow[] {
	return list.items.flatMap((item) => [
		{ text: item.text, depth: 0 as const },
		...item.children.map((text) => ({ text, depth: 1 as const }))
	]);
}

/** The inverse of `flattenList`; a sub-item without a parent above it becomes a top-level item. */
export function unflattenList(rows: ListRow[], base: Pick<ListData, 'ordered' | 'start'>): ListData {
	const items: ListData['items'] = [];
	for (const row of rows) {
		if (row.depth === 1 && items.length > 0) items[items.length - 1]!.children.push(row.text);
		else items.push({ text: row.text, children: [] });
	}
	return { ordered: base.ordered, start: base.start, items };
}
