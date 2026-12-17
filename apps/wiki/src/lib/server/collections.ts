import { buildCollections, buildNavTree, showSystemEnabled } from 'diffwiki-core';

// api -------------------------------------------------------------------------

export async function getCollections() {
  return buildCollections({ showSystem: await showSystemEnabled() });
}

export async function getNavTree() {
  return buildNavTree({ showSystem: await showSystemEnabled() });
}
