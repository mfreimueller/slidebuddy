<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import type { CourseDetailResponse } from '#lib/types.js';

	interface Props {
		courseId: string;
		/** Do students see the slide the teacher is on? Leave undefined to load it from the course. */
		enabled?: boolean;
		/** Archived courses are read-only; the toggle is hidden. Loaded with `enabled` when undefined. */
		archived?: boolean;
		/** No separator line above, for use inside a card of its own. */
		plain?: boolean;
	}
	let { courseId, enabled = $bindable(), archived = $bindable(false), plain = false }: Props = $props();

	let error = $state<string | null>(null);
	const base = $derived(`/courses/${encodeURIComponent(courseId)}`);

	onMount(() => {
		if (enabled === undefined) {
			void api<CourseDetailResponse>(base).then(
				(c) => {
					enabled = c.liveShowCurrent;
					archived = c.schoolYear.archived;
				},
				() => {}
			);
		}
	});

	async function set(value: boolean) {
		const before = enabled;
		enabled = value;
		error = null;
		try {
			await api(`${base}/live/show-current`, { method: 'PUT', body: { enabled: value } });
		} catch (e) {
			enabled = before;
			error = errorText(e, t.liveCurrent.failed);
		}
	}
</script>

{#if !archived && enabled !== undefined}
	<div class="box" class:plain>
		<label class="check t-body-s">
			<input type="checkbox" checked={enabled} onchange={(ev) => set(ev.currentTarget.checked)} />
			{t.liveCurrent.label}
		</label>
		<p class="t-body-s muted">{t.liveCurrent.hint}</p>
		{#if error}<p class="t-body-s err" role="alert">{error}</p>{/if}
	</div>
{/if}

<style>
	.box {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-2);
		padding-top: var(--space-3);
		border-top: var(--border-width-thin) solid var(--color-border-default);
	}
	.box.plain {
		padding-top: 0;
		border-top: 0;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}
	.muted {
		margin: 0;
		color: var(--color-text-muted);
	}
	.err {
		margin: 0;
		color: var(--color-text-danger);
	}
</style>
