<script lang="ts">
	import { api } from '#lib/api.js';
	import { copyText, courseMoodleLine, formatCode, joinLink } from '#lib/codes.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import LiveCurrentToggle from './LiveCurrentToggle.svelte';
	import NameSigninToggle from './NameSigninToggle.svelte';
	import type { CourseCodeResponse } from '#lib/types.js';

	interface Props {
		courseId: string;
		courseName: string;
		code: string;
		nameSigninUntil: string | null;
		nameSigninApproval: boolean;
		liveShowCurrent: boolean;
		archived: boolean;
		/** Called after a sign-in request was approved. */
		onapproved?: () => void;
	}
	let { courseId, courseName, code = $bindable(), nameSigninUntil = $bindable(), nameSigninApproval = $bindable(), liveShowCurrent = $bindable(), archived, onapproved }: Props = $props();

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
			error = t.common.copyBlocked;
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
			error = errorText(e, t.courseCode.rotateFailed);
		} finally {
			rotating = false;
		}
	}
</script>

<aside>
	<p class="t-eyebrow muted">{t.courseCode.eyebrow}</p>
	<p class="t-code-display code" aria-label={t.courseCode.aria(formatCode(code))}>{formatCode(code)}</p>
	<p class="t-code-m link">{joinLink(code).replace(/^https?:\/\//, '')}</p>
	<p class="t-body-s">{t.courseCode.text}</p>
	<div class="buttons">
		<Button block onclick={copy}>{copied ? t.common.copied : t.courseCode.copyForMoodle}</Button>
		<Button block variant="ghost" onclick={() => (confirmOpen = true)}>{t.courseCode.newCode}</Button>
	</div>
	{#if error}<p class="t-body-s err" role="alert">{error}</p>{/if}
	<p class="t-body-s muted">{t.courseCode.rotateNote}</p>
	<NameSigninToggle {courseId} bind:until={nameSigninUntil} bind:approval={nameSigninApproval} {archived} {onapproved} />
	<LiveCurrentToggle {courseId} bind:enabled={liveShowCurrent} {archived} />
</aside>

<Dialog bind:open={confirmOpen} title={t.courseCode.confirmTitle} width={440}>
	<p class="t-body-m">
		<strong class="t-code-l">{formatCode(code)}</strong> {t.courseCode.confirmAfter}
	</p>
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (confirmOpen = false)}>{t.common.cancel}</Button>
		<Button loading={rotating} onclick={rotate}>{t.courseCode.createNew}</Button>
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
		flex-direction: column;
		gap: var(--space-2);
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
