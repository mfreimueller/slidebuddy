<script lang="ts">
	// Placeholder; T9b replaces this component with the participation table. Keep the props small.
	interface Props {
		courseId: string;
	}
	let { courseId }: Props = $props();
</script>

<p class="t-body-m placeholder" data-course={courseId}>Participation appears after the first lesson.</p>

<style>
	.placeholder {
		padding: var(--space-10) var(--space-6);
		border: var(--border-width-thin) dashed var(--color-border-strong);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
		color: var(--color-text-muted);
		text-align: center;
	}
</style>
