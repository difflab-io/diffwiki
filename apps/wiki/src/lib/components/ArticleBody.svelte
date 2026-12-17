<script lang="ts">
  import { goto } from '$app/navigation';
  import { mount, unmount } from 'svelte';
  import { Prose } from '@cloudvoyant/helical-svelte';
  import { IS_STATIC } from '$lib/data-source';
  import { stripBase, withBase } from '$lib/paths';

  let { html }: { html: string } = $props();

  let articleEl = $state<HTMLElement | null>(null);

  $effect(() => {
    void html;
    const root = articleEl;
    if (!root) return;

    let cancelled = false;
    const isCancelled = () => cancelled;
    const mountedIslands: Array<Record<string, unknown>> = [];

    void hydrateRichMarkdown(root, isCancelled, mountedIslands);

    const onClick = IS_STATIC
      ? null
      : (event: MouseEvent) => {
          if (event.defaultPrevented || event.button !== 0) return;
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          const target = event.target as HTMLElement | null;
          const anchor = target?.closest('a');
          if (!anchor) return;
          if (anchor.target || anchor.hasAttribute('download') || anchor.getAttribute('rel') === 'external') return;
          const href = anchor.getAttribute('href');
          if (!href || !href.startsWith('/') || href.startsWith('//')) return;
          const [linkPath, linkHash] = href.split('#');
          const currentPath = stripBase(window.location.pathname);
          const targetPath = stripBase(linkPath.split('?')[0]);
          if (linkHash !== undefined && targetPath === currentPath) {
            event.preventDefault();
            const el = linkHash ? document.getElementById(decodeURIComponent(linkHash)) : null;
            if (el) el.scrollIntoView();
            else window.scrollTo({ top: 0 });
            history.replaceState(null, '', withBase(href));
            return;
          }
          event.preventDefault();
          void goto(withBase(stripBase(href)));
        };

    if (onClick) root.addEventListener('click', onClick, true);

    const isFreshFence = (n: Node) =>
      n instanceof HTMLElement &&
      (n.matches('pre.shiki, pre.mermaid') || n.querySelector('pre.shiki, pre.mermaid') !== null);
    const contentObserver = new MutationObserver((records) => {
      if (records.some((r) => [...r.addedNodes].some(isFreshFence))) {
        void hydrateRichMarkdown(root, isCancelled, mountedIslands);
      }
    });
    contentObserver.observe(root, { childList: true, subtree: true });

    return () => {
      cancelled = true;
      if (onClick) root.removeEventListener('click', onClick, true);
      contentObserver.disconnect();
      for (const instance of mountedIslands) {
        void unmount(instance);
      }
    };
  });

  async function hydrateRichMarkdown(
    root: HTMLElement,
    isCancelled: () => boolean,
    islands: Array<Record<string, unknown>>,
  ): Promise<void> {
    const codeBlocks = [...root.querySelectorAll<HTMLPreElement>('pre.shiki')].filter(
      (pre) => !pre.closest('[data-code-block]'),
    );
    const mermaidBlocks = [...root.querySelectorAll<HTMLElement>('pre.mermaid')];
    if (codeBlocks.length === 0 && mermaidBlocks.length === 0) return;

    if (codeBlocks.length > 0) {
      const { CodeBlock } = await import('@cloudvoyant/helical-svelte/code-block');
      if (isCancelled()) return;
      for (const pre of codeBlocks) {
        if (!pre.isConnected || pre.closest('[data-code-block]')) continue;
        const codeEl = pre.querySelector('code');
        const langMatch = codeEl?.className.match(/language-(\S+)/);
        const rawLang = langMatch?.[1] ?? 'text';
        const language = rawLang === 'plaintext' ? 'text' : rawLang;
        const code = pre.textContent ?? '';
        const preHtml = pre.outerHTML;

        const host = document.createElement('div');
        host.className = 'not-prose my-4';
        pre.replaceWith(host);

        islands.push(mount(CodeBlock, { target: host, props: { code, language, html: preHtml } }));
      }
    }

    if (mermaidBlocks.length > 0) {
      const { Mermaid } = await import('@cloudvoyant/helical-svelte/mermaid');
      if (isCancelled()) return;
      for (const pre of mermaidBlocks) {
        if (!pre.isConnected) continue;
        const code = pre.textContent ?? '';

        const host = document.createElement('div');
        host.className = 'not-prose my-4';
        pre.replaceWith(host);

        islands.push(mount(Mermaid, { target: host, props: { code } }));
      }
    }
  }
</script>

<Prose class="max-w-none">
  <article bind:this={articleEl}>
    {@html html}
  </article>
</Prose>
