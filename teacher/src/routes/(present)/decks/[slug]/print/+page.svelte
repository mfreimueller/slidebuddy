<script lang="ts">
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';
	import Button from '#lib/components/Button.svelte';
	import PrintSheet from '#lib/components/PrintSheet.svelte';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import type { DeckPrintResponse } from '#lib/types.js';

	let deck = $state<DeckPrintResponse | null>(null);
	let error = $state<string | null>(null);

	onMount(async () => {
		try {
			deck = await api<DeckPrintResponse>(`/teacher/decks/${encodeURIComponent(page.params.slug ?? '')}/print`);
		} catch (e) {
			error = errorText(e, t.decks.printLoadFailed);
		}
	});
</script>

{#if deck}
	<PrintSheet title={deck.title} css={deck.css} slides={deck.slides} backHref="/decks" />
{:else if error}
	<main class="msg">
		<p role="alert">{error}</p>
		<Button variant="secondary" href="/decks">{t.decks.backToDecks}</Button>
	</main>
{:else}
	<main class="msg" aria-busy="true"><p>{t.decks.preparingPdf}</p></main>
{/if}

<style>
	.msg {
		padding: var(--space-5);
	}
</style>
