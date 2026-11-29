<script lang="ts">
	import { api, ApiError } from '#lib/api.js';
	import { copyText, courseMoodleLine, formatCode, joinLink } from '#lib/codes.js';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import NameSigninToggle from './NameSigninToggle.svelte';
	import type { CourseCodeResponse } from '#lib/types.js';

	interface Props {
		courseId: string;
		courseName: string;
		code: string;
		nameSigninUntil: string | null;
		archived: boolean;
	}
	let { courseId, courseName, code = $bindable(), nameSigninUntil = $bindable(), archived }: Props = $props();

	let copied = $state(false);
	let confirmOpen = $state(false);
	let rotating = $state(false);
	let error = $state<string | null>(null);

	async function copy() {
		if (await copyText(courseMoodleLine(courseName, code))) {
			copied = true;
			error = null;
			setTimeout(() => (copied = false), 2000);
		} else {
			error = 'Copying is not allowed in this browser. Select the code and copy it by hand.';
		}
	}

	async function rotate() {
		rotating = true;
		try {
			code = (await api<CourseCodeResponse>(`/courses/${encodeURIComponent(courseId)}/code`, { method: 'POST', body: {} })).code;
			confirmOpen = false;
			error = null;
		} catch (e) {
			confirmOpen = false;
			error = e instanceof ApiError ? e.message : 'Could not create a new code.';
		} finally {
			rotating = false;
		}
	}
</script>

<aside>
	<p class="t-eyebrow muted">Course code</p>
	<p class="t-code-display code" aria-label="Course code {formatCode(code)}">{formatCode(code)}</p>
	<p class="t-code-m link">{joinLink(code).replace(/^https?:\/\//, '')}</p>
	<p class="t-body-s">
		Post it once in the Moodle course. Each student signs in with their school email and keeps their own access.
	</p>
	<div class="buttons">
		<Button onclick={copy}>{copied ? 'Copied' : 'Copy for Moodle'}</Button>
		<Button variant="ghost" onclick={() => (confirmOpen = true)}>New code</Button>
	</div>
	{#if error}<p class="t-body-s err" role="alert">{error}</p>{/if}
	<p class="t-body-s muted">A new code stops the old one immediately. Students who are signed in stay signed in.</p>
	<NameSigninToggle {courseId} bind:until={nameSigninUntil} {archived} />
</aside>

<Dialog bind:open={confirmOpen} title="Create a new course code?" width={440}>
	<p class="t-body-m">
		<strong class="t-code-l">{formatCode(code)}</strong> stops working right away. Students who are already signed in stay
		signed in. Post the new code in Moodle.
	</p>
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (confirmOpen = false)}>Cancel</Button>
		<Button loading={rotating} onclick={rotate}>Create new code</Button>
	</div>
</Dialog>

<style>
	aside {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-5);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.muted {
		color: var(--color-text-muted);
	}
	.code {
		font-size: 40px;
		line-height: 48px;
	}
	.link {
		color: var(--color-text-muted);
		overflow-wrap: anywhere;
	}
	.buttons {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}
	.err {
		color: var(--color-text-danger);
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
</style>
