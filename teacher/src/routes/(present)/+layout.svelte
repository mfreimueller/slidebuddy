<script lang="ts">
	let { children } = $props();
</script>

<!-- No app shell: this window is shown on the projector. -->
{@render children()}
