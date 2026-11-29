<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import Button from '#lib/components/Button.svelte';
	import PrintSheet from '#lib/components/PrintSheet.svelte';
	import type { ReviewResponse } from '#lib/types.js';

	const code = (page.url.searchParams.get('code') ?? '').toUpperCase();
	let review = $state<ReviewResponse | null>(null);
	let error = $state<string | null>(null);

	onMount(async () => {
		try {
			review = await api<ReviewResponse>(`/review/${encodeURIComponent(code)}`);
		} catch (e) {
			error =
				e instanceof ApiError && e.status === 404
					? 'This review code doesn’t work (any more).'
					: e instanceof Error
						? e.message
						: 'Something went wrong.';
		}
	});
	const back = `${resolve('/review')}?code=${encodeURIComponent(code)}`;
</script>

{#if review}
	<PrintSheet title={review.title} css={review.css} slides={review.slides} backHref={back} />
{:else if error}
	<main class="msg">
		<p role="alert">{error}</p>
		<Button variant="secondary" href={resolve('/')}>Back to start</Button>
	</main>
{:else}
	<main class="msg" aria-busy="true"><p>Preparing the PDF…</p></main>
{/if}

<style>
	.msg {
		padding: var(--space-5);
	}
</style>
