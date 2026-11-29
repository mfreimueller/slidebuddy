<script lang="ts">
	interface Props {
		/** Up to two letters; shown as given (uppercased). */
		initials: string;
		size?: number;
	}
	let { initials, size = 32 }: Props = $props();
</script>

<span class="avatar" style:width="{size}px" style:height="{size}px" style:font-size="{Math.round(size * 0.38)}px" aria-hidden="true">
	{initials.slice(0, 2).toUpperCase()}
</span>

<style>
	.avatar {
		display: inline-grid;
		place-items: center;
		flex-shrink: 0;
		border-radius: var(--radius-full);
		background: var(--color-bg-subtle);
		color: var(--color-text-secondary);
		font-family: var(--font-sans);
		font-weight: 700;
		line-height: 1;
	}
</style>
