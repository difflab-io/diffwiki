<script lang="ts">
  import { cn } from '@cloudvoyant/helical-ui';
  import { cyclingTextStyles } from './styles';
  import type { CyclingTextProps } from './types';

  const ROLL_MS = 500;

  let { phrases, intervalMs = 2600, class: className }: CyclingTextProps = $props();

  let active = $state(0);
  let prev = $state<number | null>(null);
  let mounted = $state(false);
  let width = $state<number | undefined>(undefined);
  let activeEl = $state<HTMLSpanElement | null>(null);

  $effect(() => {
    mounted = true;
  });

  $effect(() => {
    if (phrases.length < 2) return;
    const len = phrases.length;
    const ms = intervalMs;
    const id = setInterval(() => {
      prev = active;
      active = (active + 1) % len;
    }, ms);
    return () => clearInterval(id);
  });

  $effect(() => {
    if (prev == null) return;
    const t = setTimeout(() => {
      prev = null;
    }, ROLL_MS + 20);
    return () => clearTimeout(t);
  });

  $effect(() => {
    void active;
    void mounted;
    if (activeEl) {
      width = activeEl.offsetWidth;
    }
  });
</script>

{#if !mounted}
  <span class={className}>{phrases[active]}</span>
{:else}
  <span class={cyclingTextStyles.container} style={width != null ? `width: ${width}px` : undefined}>
    {#if prev != null && prev !== active}
      {#key `out-${prev}`}
        <span
          aria-hidden="true"
          class={cn(cyclingTextStyles.outgoing, className)}
          style={`animation: tagline-roll-out ${ROLL_MS}ms ease-out forwards`}
        >
          {phrases[prev]}
        </span>
      {/key}
    {/if}
    {#key `in-${active}`}
      <span
        bind:this={activeEl}
        aria-label={phrases[active]}
        class={cn(cyclingTextStyles.incoming, className)}
        style={prev != null ? `animation: tagline-roll-in ${ROLL_MS}ms ease-out` : undefined}
      >
        {phrases[active]}
      </span>
    {/key}
  </span>
{/if}
