<script lang="ts">
	// S5: the teacher removed this student from a course.
	import { resolve } from '$app/paths';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';
	import TopBar from './TopBar.svelte';

	let { courseName = null, name }: { courseName?: string | null; name?: string } = $props();
</script>

<TopBar {name} />
<main>
	<Icon name="lock" size={48} />
	<h1 class="t-h1">No access{courseName ? ` to ${courseName}` : ' to this course'}</h1>
	<p class="t-body-l">
		Your teacher removed your access to this course. Talk to them if you think this is a mistake — they can give it back
		without you signing in again.
	</p>
	<Button variant="secondary" size="l" block href={resolve('/courses')}>Your other courses</Button>
</main>

<style>
	main {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-5);
		max-width: 440px;
		margin: 0 auto;
		padding: var(--space-12) var(--space-5) var(--space-6);
	}
	p {
		margin: 0;
		color: var(--color-text-secondary);
	}
</style>
