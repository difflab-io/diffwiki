<script lang="ts">
  import { goto } from '$app/navigation';
  import { mount, unmount } from 'svelte';
  import { Prose } from '@cloudvoyant/helical-svelte';
  import { IS_STATIC } from '$lib/data-source';
  import { stripBase, withBase } from '$lib/paths';

  interface MountedIsland {
    instance: Record<string, unknown>;
    host: HTMLElement;
    original: HTMLElement;
    absorbedLabel?: HTMLElement;
  }

  let { html }: { html: string } = $props();

  let articleEl = $state<HTMLElement | null>(null);

  $effect(() => {
    void html;
    const root = articleEl;
    if (!root) return;

    let cancelled = false;
    const isCancelled = () => cancelled;
    const mountedIslands: MountedIsland[] = [];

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
      !n.closest('[data-code-block]') &&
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
      for (const { instance, host, original, absorbedLabel } of mountedIslands) {
        void unmount(instance);
        if (host.isConnected) host.replaceWith(original);
        if (absorbedLabel) absorbedLabel.hidden = false;
      }
    };
  });

  function findPrecedingCodeLabel(pre: HTMLElement): { el: HTMLElement; text: string } | undefined {
    const prev = pre.previousElementSibling;
    if (!(prev instanceof HTMLParagraphElement) || prev.hidden) return undefined;
    if (prev.children.length !== 1) return undefined;
    const only = prev.firstElementChild;
    if (!(only instanceof HTMLElement) || only.tagName !== 'CODE') return undefined;
    // Reject paragraphs that also contain surrounding non-whitespace prose text.
    const extraText = [...prev.childNodes]
      .filter((n) => n !== only)
      .map((n) => n.textContent ?? '')
      .join('')
      .trim();
    if (extraText.length > 0) return undefined;
    const text = (only.textContent ?? '').trim();
    if (!text || text.length > 140) return undefined;
    return { el: prev, text };
  }

  async function hydrateRichMarkdown(
    root: HTMLElement,
    isCancelled: () => boolean,
    islands: MountedIsland[],
  ): Promise<void> {
    const codeBlocks = [...root.querySelectorAll<HTMLPreElement>('pre.shiki')].filter(
      (pre) => !pre.closest('[data-code-block]'),
    );
    const mermaidBlocks = [...root.querySelectorAll<HTMLElement>('pre.mermaid')];
    if (codeBlocks.length === 0 && mermaidBlocks.length === 0) return;

    if (codeBlocks.length > 0) {
      let CodeBlock: typeof import('@cloudvoyant/helical-svelte/code-block').CodeBlock;
      try {
        ({ CodeBlock } = await import('@cloudvoyant/helical-svelte/code-block'));
      } catch {
        return;
      }
      if (isCancelled()) return;
      for (const pre of codeBlocks) {
        if (!pre.isConnected || pre.closest('[data-code-block]')) continue;
        const codeEl = pre.querySelector('code');
        const langMatch = codeEl?.className.match(/language-(\S+)/);
        const rawLang = pre.dataset.lang || langMatch?.[1] || 'text';
        const language = rawLang === 'plaintext' ? 'text' : rawLang;
        const code = pre.textContent ?? '';
        const preHtml = pre.outerHTML;
        const label = findPrecedingCodeLabel(pre);

        const host = document.createElement('div');
        host.className = 'not-prose my-4';
        if (label) label.el.hidden = true;
        pre.replaceWith(host);

        islands.push({
          instance: mount(CodeBlock, {
            target: host,
            props: { code, language, ...(label ? { filename: label.text } : {}), html: preHtml },
          }),
          host,
          original: pre,
          absorbedLabel: label?.el,
        });
      }
    }

    if (mermaidBlocks.length > 0) {
      let Mermaid: typeof import('@cloudvoyant/helical-svelte/mermaid').Mermaid;
      try {
        ({ Mermaid } = await import('@cloudvoyant/helical-svelte/mermaid'));
      } catch {
        return;
      }
      if (isCancelled()) return;
      for (const pre of mermaidBlocks) {
        if (!pre.isConnected) continue;
        const code = pre.textContent ?? '';

        const host = document.createElement('div');
        host.className = 'not-prose my-4';
        pre.replaceWith(host);

        islands.push({
          instance: mount(Mermaid, { target: host, props: { code } }),
          host,
          original: pre,
        });
      }
    }
  }
</script>

<Prose class="max-w-none">
  <article bind:this={articleEl}>
    {@html html}
  </article>
</Prose>
