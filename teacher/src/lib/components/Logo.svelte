<script lang="ts">
	import Icon from './Icon.svelte';

	let { inverse = false }: { inverse?: boolean } = $props();
</script>

<div class="logo" class:inverse>
	<span class="mark" aria-hidden="true"><Icon name="play" size={14} /></span>
	<span class="name">SlideBuddy</span>
</div>

<style>
	.logo {
		display: flex;
		align-items: center;
		gap: 10px;
		font: 700 18px/22px var(--font-sans);
		color: var(--color-text-primary);
	}
	.mark {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: var(--radius-sm);
		background: var(--color-bg-primary);
		color: var(--color-text-inverse);
	}
	.inverse {
		color: var(--color-text-inverse);
	}
	.inverse .mark {
		background: var(--color-text-inverse);
		color: var(--color-bg-primary);
	}
</style>
