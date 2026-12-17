<script lang="ts">
  import type { SVGAttributes } from 'svelte/elements';

  export type DiffwikiMarkProps = SVGAttributes<SVGSVGElement>;

  let { ...rest }: DiffwikiMarkProps = $props();
</script>

<svg
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-linecap="round"
  stroke-linejoin="round"
  role="img"
  aria-label="diffwiki"
  {...rest}
>
  <path d="M2.9 12h18.2" stroke-width="1.2" opacity="0.65" style="stroke: var(--primary)" />
  <path
    d="m 11.944467,2.8055333 c -6.7249682,3.9262858 -6.7249682,14.4626477 0,18.3889337"
    stroke-width="1.31107"
    opacity="0.55"
    style="stroke: var(--primary)"
  />
  <path
    d="m 12.038506,2.7885061 c 6.368356,3.9335569 6.368356,14.4894309 0,18.4229879"
    stroke-width="1.27701"
    opacity="0.55"
    style="stroke: var(--primary)"
  />
  <path d="M 11.957819,14.860823 V 3.7621879" stroke-width="1.42809" />
  <ellipse
    cx="16.583239"
    cy="12.085664"
    rx="1.4253384"
    ry="1.4504645"
    stroke-width="0.845792"
    style="fill: var(--background)"
  />
  <ellipse
    cx="11.909781"
    cy="16.824411"
    rx="1.4253384"
    ry="1.4504645"
    stroke-width="0.845792"
    style="fill: var(--background)"
  />
  <path
    d="m 11.960033,2.713621 c 0,0 2.373317,1.5266573 3.467405,3.567909 1.192413,2.2246978 1.256306,4.170937 1.256306,4.170937"
    stroke-width="1.2"
  />
  <circle cx="12" cy="12" r="9.25" stroke-width="1.6" />
</svg>
