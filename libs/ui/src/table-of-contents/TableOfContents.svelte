<script lang="ts">
  import { cn } from '@cloudvoyant/helical-ui';
  import { tableOfContentsStyles } from './styles';
  import type { TableOfContentsProps } from './types';

  const SCROLL_OFFSET = 120;

  let { items, title = 'On this page', class: className }: TableOfContentsProps = $props();

  const visible = $derived(items.filter((item) => item.depth >= 2 && item.depth <= 3));
  let scrolledActive = $state<string | null>(null);
  const active = $derived(
    scrolledActive && visible.some((item) => item.value === scrolledActive)
      ? scrolledActive
      : (visible[0]?.value ?? ''),
  );

  $effect(() => {
    const currentVisible = visible;
    if (currentVisible.length === 0) return;

    let raf = 0;

    const compute = () => {
      raf = 0;
      const last = currentVisible[currentVisible.length - 1];
      const scrollEl = document.documentElement;
      const atBottom = window.innerHeight + window.scrollY >= scrollEl.scrollHeight - 2;

      if (atBottom && last) {
        scrolledActive = last.value;
        return;
      }

      let current = currentVisible[0]?.value ?? '';
      for (const item of currentVisible) {
        const el = document.getElementById(item.value);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= SCROLL_OFFSET) {
          current = item.value;
        } else {
          break;
        }
      }
      scrolledActive = current;
    };

    const onScroll = () => {
      if (!raf) {
        raf = requestAnimationFrame(compute);
      }
    };

    compute();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  });
</script>

{#if visible.length > 0}
  <nav aria-label="Table of contents" class={cn(tableOfContentsStyles.nav, className)}>
    <p class={tableOfContentsStyles.title}>{title}</p>
    <ul class={tableOfContentsStyles.list}>
      {#each visible as item (item.value)}
        {@const isCurrent = active === item.value}
        <li>
          <a
            href={`#${item.value}`}
            aria-current={isCurrent ? 'location' : undefined}
            class={cn(tableOfContentsStyles.link, isCurrent && tableOfContentsStyles.linkActive)}
            style={`border-left-color: ${isCurrent ? 'var(--primary)' : 'transparent'}; padding-left: ${0.625 + (item.depth - 2) * 0.625}rem`}
          >
            {item.label}
          </a>
        </li>
      {/each}
    </ul>
  </nav>
{/if}
