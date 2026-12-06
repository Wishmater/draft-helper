<script lang="ts">
	import { HERO_OPTIONS } from '../domain/heroes';
	import { inputClass, labelClass } from './styles';

	let {
		id,
		label,
		value = $bindable(''),
		placeholder = 'Choose a hero',
		disabled = false
	}: {
		id: string;
		label: string;
		value?: number | '';
		placeholder?: string;
		disabled?: boolean;
	} = $props();
</script>

<label class={labelClass} for={id}>{label}</label>
<select {id} {disabled} class="{inputClass} mt-1" bind:value>
	<option value="">{placeholder}</option>
	{#each HERO_OPTIONS as hero (hero.id)}
		<option value={hero.id}>{hero.name}</option>
	{/each}
</select>
