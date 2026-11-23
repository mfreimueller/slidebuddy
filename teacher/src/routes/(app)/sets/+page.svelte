<svelte:head><title>Exercise sets · SlideBuddy</title></svelte:head>

<div class="head">
	<h1>Exercise sets</h1>
	<p>Reusable templates for your presentations: exercises plus name/anonymous setting.</p>
</div>

<div class="empty">
	<p>No exercise sets yet.</p>
	<p class="muted">Creating and importing exercise sets arrives in milestone 2.</p>
</div>

<style>
	.head {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-bottom: 24px;
	}
	h1 {
		font-size: 24px;
		font-weight: 700;
	}
	.head p {
		color: var(--text-muted);
	}
	.empty {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 32px;
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-lg);
		background: var(--surface);
		text-align: center;
	}
	.muted {
		color: var(--text-muted);
		font-size: 13px;
	}
</style>
