// Maps the (English, developer-facing) text of `fallbackReason` to a translation key.

export type ReasonKey =
	| 'empty'
	| 'onlyComments'
	| 'listContinuation'
	| 'mixedList'
	| 'nestedList'
	| 'indented'
	| 'table'
	| 'severalTables'
	| 'tableMixed'
	| 'blockquote'
	| 'customHtml'
	| 'imageMixed'
	| 'comment'
	| 'fence'
	| 'unclosedFence'
	| 'unbalancedHtml'
	| 'headingLevel'
	| 'twoBoxes'
	| 'extraContent'
	| 'titleExtra'
	| 'exerciseExtra'
	| 'exerciseJson'
	| 'tooManyExercises'
	| 'columns'
	| 'severalCode'
	| 'codeAndImage'
	| 'severalImages'
	| 'imageStyle'
	| 'backgroundMixed'
	| 'headingOnly'
	| 'style'
	| 'other';

const TABLE: [RegExp, ReasonKey][] = [
	[/^empty$/, 'empty'],
	[/^only comments$/, 'onlyComments'],
	[/^list item with continuation/, 'listContinuation'],
	[/^mixed list/, 'mixedList'],
	[/^unsupported nested list/, 'nestedList'],
	[/^indented content/, 'indented'],
	[/^table$/, 'table'],
	[/^several tables$/, 'severalTables'],
	[/^table with /, 'tableMixed'],
	[/^blockquote$/, 'blockquote'],
	[/^custom html$/, 'customHtml'],
	[/^image mixed with text$/, 'imageMixed'],
	[/^unterminated or inline comment$/, 'comment'],
	[/^indented or inline fence$/, 'fence'],
	[/^unclosed code fence$/, 'unclosedFence'],
	[/^unbalanced html$/, 'unbalancedHtml'],
	[/^heading level \d+/, 'headingLevel'],
	[/^two highlight boxes$/, 'twoBoxes'],
	[/^extra content/, 'extraContent'],
	[/^title slide with extra content$/, 'titleExtra'],
	[/^exercise slide with/, 'exerciseExtra'],
	[/^exercise JSON invalid$/, 'exerciseJson'],
	[/^more than 3 exercises$/, 'tooManyExercises'],
	[/^columns in an unsupported shape$/, 'columns'],
	[/^several code blocks$/, 'severalCode'],
	[/^code block and image$/, 'codeAndImage'],
	[/^several images$/, 'severalImages'],
	[/^image style not supported$/, 'imageStyle'],
	[/^background image mixed/, 'backgroundMixed'],
	[/^heading only$/, 'headingOnly'],
	[/^style differs/, 'style']
];

export function reasonKey(reason: string): { key: ReasonKey; level?: number } {
	for (const [re, key] of TABLE) {
		if (re.test(reason)) {
			const level = key === 'headingLevel' ? Number(/\d+/.exec(reason)![0]) : undefined;
			return { key, level };
		}
	}
	return { key: 'other' };
}
