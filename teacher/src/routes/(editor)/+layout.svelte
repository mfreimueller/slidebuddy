<script lang="ts">
	let { children } = $props();
</script>

<!-- Full-width workspace without the app sidebar: the editor needs the room. -->
{@render children()}
