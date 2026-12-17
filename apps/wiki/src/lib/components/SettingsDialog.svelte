<script lang="ts">
  import { Settings2, X } from 'lucide-svelte';
  import {
    Button,
    Dialog,
    DialogBackdrop,
    DialogContent,
    DialogDismiss,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
    LightSwitch,
    ThemeSelector,
    themeService,
  } from '@cloudvoyant/helical-svelte';

  let mounted = $state(false);

  $effect(() => {
    mounted = true;
  });
</script>

<Dialog>
  <DialogTrigger>
    {#snippet asChild(triggerProps)}
      <Button
        {...triggerProps()}
        variant="text"
        color="secondary"
        size="icon"
        class="h-9 w-9"
        aria-label="Open settings"
      >
        <Settings2 class="h-[18px] w-[18px]" aria-hidden="true" />
      </Button>
    {/snippet}
  </DialogTrigger>
  <DialogBackdrop />
  <DialogContent class="max-w-md" aria-describedby={undefined}>
    <DialogHeader class="flex-row items-center justify-between">
      <DialogTitle class="flex items-center gap-2">
        <Settings2 class="size-4" aria-hidden="true" />
        Settings
      </DialogTitle>
      <DialogDismiss aria-label="Close settings">
        <X class="size-4" aria-hidden="true" />
      </DialogDismiss>
    </DialogHeader>

    {#if mounted}
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-medium text-muted-foreground">Color mode</span>
        <LightSwitch mode={themeService.themeMode} onModeChange={(next) => themeService.setThemeMode(next)} />
      </div>

      <div class="flex flex-col gap-1.5">
        <span class="text-xs font-medium text-muted-foreground">Theme</span>
        <ThemeSelector value={themeService.theme} onValueChange={(next) => themeService.setTheme(next)} />
      </div>
    {/if}
  </DialogContent>
</Dialog>
