<script lang="ts" module>
	export type IconName =
		| 'check'
		| 'x'
		| 'arrow-right'
		| 'plus'
		| 'lock'
		| 'users'
		| 'eye'
		| 'upload'
		| 'log-out'
		| 'hourglass'
		| 'grip'
		| 'play'
		| 'half'
		| 'arrow-left'
		| 'chevron-right'
		| 'maximize'
		| 'minimize'
		| 'panel-close'
		| 'panel-open';
</script>

<script lang="ts">
	interface Props {
		name: IconName;
		size?: number;
		/** Accessible name; icons are decorative (aria-hidden) when omitted. */
		label?: string;
	}
	let { name, size = 20, label }: Props = $props();
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	role={label ? 'img' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : 'true'}
	focusable="false"
>
	{#if name === 'check'}
		<path d="M20 6 9 17l-5-5" />
	{:else if name === 'x'}
		<path d="M18 6 6 18M6 6l12 12" />
	{:else if name === 'arrow-right'}
		<path d="M5 12h14M12 5l7 7-7 7" />
	{:else if name === 'plus'}
		<path d="M12 5v14M5 12h14" />
	{:else if name === 'lock'}
		<rect x="4" y="11" width="16" height="10" rx="2" />
		<path d="M8 11V7a4 4 0 0 1 8 0v4" />
	{:else if name === 'users'}
		<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
		<circle cx="9" cy="7" r="4" />
		<path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
	{:else if name === 'eye'}
		<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
		<circle cx="12" cy="12" r="3" />
	{:else if name === 'upload'}
		<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
	{:else if name === 'log-out'}
		<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
	{:else if name === 'hourglass'}
		<path d="M5 22h14M5 2h14M17 22v-4.17a2 2 0 0 0-.59-1.42L12 12l-4.41 4.41A2 2 0 0 0 7 17.83V22M7 2v4.17a2 2 0 0 0 .59 1.42L12 12l4.41-4.41A2 2 0 0 0 17 6.17V2" />
	{:else if name === 'grip'}
		<g fill="currentColor" stroke="none">
			<circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" />
			<circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" />
			<circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" />
		</g>
	{:else if name === 'half'}
		<circle cx="12" cy="12" r="9" />
		<path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" />
	{:else if name === 'arrow-left'}
		<path d="M19 12H5M12 19l-7-7 7-7" />
	{:else if name === 'chevron-right'}
		<path d="m9 6 6 6-6 6" />
	{:else if name === 'maximize'}
		<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" />
	{:else if name === 'minimize'}
		<path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3" />
	{:else if name === 'panel-close'}
		<rect x="3" y="4" width="18" height="16" rx="2" />
		<path d="M9 4v16M16 10l-2 2 2 2" />
	{:else if name === 'panel-open'}
		<rect x="3" y="4" width="18" height="16" rx="2" />
		<path d="M9 4v16M14 10l2 2-2 2" />
	{:else if name === 'play'}
		<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.4-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" fill="currentColor" />
	{/if}
</svg>

<style>
	svg {
		flex-shrink: 0;
	}
</style>
